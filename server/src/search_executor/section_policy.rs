//! Splits the hits of a search into its result sections.
//!
//! Meilisearch ranks the hits of every facet in one federated window, so the
//! hits of one facet can push every hit of another out of the result budget.
//! The policy shares the budget between the facets, keeps a visible slot for
//! the top hit of the facets a search most likely means, and orders the
//! sections by their best admitted hit. It does no I/O: the Meilisearch
//! adapter fetches the hits and asks it which facets need a top hit fetched
//! beyond the window.

use std::ops::Range;

use unicode_normalization::UnicodeNormalization as _;
use unicode_normalization::char::is_combining_mark;

use super::{
    EventEntry, EventSection, LectureEntry, LectureSection, LocationEntry, LocationSection,
    ResultFacet, ResultsSection,
};
use crate::external::meilisearch::{EventMSHit, GeoMSHit, LectureMSHit, MSHit};
use crate::routes::search::Limits;

/// The facets Meilisearch finds, in the order their top hits beyond the window
/// rank.
const FACETS: [ResultFacet; 6] = [
    ResultFacet::Sites,
    ResultFacet::Buildings,
    ResultFacet::Rooms,
    ResultFacet::Pois,
    ResultFacet::Lectures,
    ResultFacet::Events,
];

/// A Meilisearch hit, reduced to what the policy reads.
pub(crate) struct Hit {
    document: MSHit,
    highlighted_name: String,
    name_matches: Vec<Range<usize>>,
}

impl Hit {
    /// `name_matches` are the byte ranges of the document's name that the query
    /// matched, as Meilisearch reports them.
    pub(crate) fn new(
        document: MSHit,
        highlighted_name: String,
        name_matches: Vec<Range<usize>>,
    ) -> Self {
        Self {
            document,
            highlighted_name,
            name_matches,
        }
    }

    fn facet(&self) -> ResultFacet {
        match self.document {
            MSHit::Site(_) => ResultFacet::Sites,
            MSHit::Building(_) => ResultFacet::Buildings,
            MSHit::Room(_) => ResultFacet::Rooms,
            MSHit::Poi(_) => ResultFacet::Pois,
            MSHit::Lecture(_) => ResultFacet::Lectures,
            MSHit::Event(_) => ResultFacet::Events,
        }
    }

    fn is_named_by(&self, query: &str) -> bool {
        matches_every_word(self.document.name(), &self.name_matches, query)
    }
}

/// The estimated number of hits of each facet, including the ones not fetched.
#[derive(Default)]
pub(crate) struct FacetTotals {
    pub(crate) sites: usize,
    pub(crate) buildings: usize,
    pub(crate) rooms: usize,
    pub(crate) pois: usize,
    pub(crate) lectures: usize,
    pub(crate) events: usize,
}

impl FacetTotals {
    fn of(&self, facet: ResultFacet) -> usize {
        match facet {
            ResultFacet::Sites => self.sites,
            ResultFacet::Buildings => self.buildings,
            ResultFacet::Rooms => self.rooms,
            ResultFacet::Pois => self.pois,
            ResultFacet::Lectures => self.lectures,
            ResultFacet::Events => self.events,
            // Nominatim, not Meilisearch, finds the addresses.
            ResultFacet::Addresses => 0,
        }
    }
}

/// The hits of one search: the window Meilisearch ranked across all facets,
/// and the top hits of the facets the window holds none of.
pub(crate) struct Ranking {
    window: Vec<Hit>,
    beyond_window: Vec<Hit>,
    totals: FacetTotals,
}

impl Ranking {
    pub(crate) fn new(window: Vec<Hit>, totals: FacetTotals) -> Self {
        Self {
            window,
            beyond_window: Vec::new(),
            totals,
        }
    }

    /// The facets that may keep a visible slot for their top hit but have no
    /// hit in the window, in the order their top hits are to be added.
    ///
    /// Whether a POI or lecture keeps its slot depends on the name of its top
    /// hit, so it is fetched before that is known.
    pub(crate) fn facets_to_top_up(&self, limits: &Limits) -> Vec<ResultFacet> {
        FACETS
            .into_iter()
            .filter(|&facet| Reservation::of(facet, limits) != Reservation::Never)
            .filter(|&facet| self.totals.of(facet) > 0)
            .filter(|&facet| !self.window.iter().any(|hit| hit.facet() == facet))
            .collect()
    }

    /// Adds the top hits fetched for [`Self::facets_to_top_up`], which rank
    /// below the whole window.
    pub(crate) fn top_up(&mut self, top_hits: Vec<Hit>) {
        self.beyond_window.extend(top_hits);
    }

    /// Splits the hits into one section per facet.
    ///
    /// A section holds at most its facet's limit of entries, and all sections
    /// together show at most `limits.total_count` of them by default; the rest
    /// are hidden behind "expand". Sections lead in the order of their best
    /// admitted hit, and the others trail so that their hit estimate stays
    /// visible. `query` is what the user typed, matched against the names of
    /// POIs and lectures.
    #[tracing::instrument(skip(self))]
    pub(crate) fn into_sections(self, limits: &Limits, query: &str) -> Vec<ResultsSection> {
        let Self {
            window,
            beyond_window,
            totals,
        } = self;
        let reserved = |facet: ResultFacet| {
            let top_hit = window
                .iter()
                .chain(&beyond_window)
                .find(|hit| hit.facet() == facet);
            Reservation::of(facet, limits).holds(top_hit, query)
        };
        let mut ledger = Ledger::new(limits, &totals, reserved);

        let ranked = window.into_iter().map(|hit| (hit, Placement::InWindow));
        let topped_up = beyond_window
            .into_iter()
            .map(|hit| (hit, Placement::BeyondWindow));
        for (hit, placement) in ranked.chain(topped_up) {
            let shown = ledger.shown();
            if shown >= limits.total_count {
                break;
            }
            let fits = placement == Placement::InWindow
                && (shown == 0 || shown + ledger.open_reservations() < limits.total_count);
            ledger.offer(hit, fits);
        }
        ledger.into_sections(limits)
    }
}

/// How a facet keeps a visible slot when hits of other facets outrank all of its own.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Reservation {
    /// The facet only shows the hits that rank into the budget.
    Never,
    /// The facet's top hit keeps a slot.
    TopHit,
    /// The facet's top hit keeps a slot if its name holds every query word, as
    /// searches for rooms match POIs and lectures by chance.
    TopHitNamedByQuery,
}

impl Reservation {
    fn of(facet: ResultFacet, limits: &Limits) -> Self {
        if limit(limits, facet) == 0 {
            return Self::Never;
        }
        match facet {
            ResultFacet::Sites | ResultFacet::Buildings => Self::TopHit,
            ResultFacet::Pois | ResultFacet::Lectures => Self::TopHitNamedByQuery,
            ResultFacet::Rooms | ResultFacet::Events | ResultFacet::Addresses => Self::Never,
        }
    }

    fn holds(self, top_hit: Option<&Hit>, query: &str) -> bool {
        match self {
            Self::Never => false,
            Self::TopHit => top_hit.is_some(),
            Self::TopHitNamedByQuery => top_hit.is_some_and(|hit| hit.is_named_by(query)),
        }
    }
}

fn limit(limits: &Limits, facet: ResultFacet) -> usize {
    match facet {
        ResultFacet::Sites => limits.sites_count,
        ResultFacet::Buildings => limits.buildings_count,
        ResultFacet::Rooms => limits.rooms_count,
        ResultFacet::Pois => limits.pois_count,
        ResultFacet::Lectures => limits.lectures_count,
        ResultFacet::Events => limits.events_count,
        ResultFacet::Addresses => 0,
    }
}

/// Where a hit ranks relative to the fetched window.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Placement {
    InWindow,
    /// An unknown number of hits outside the window outrank it, so it only
    /// takes a reserved slot.
    BeyondWindow,
}

/// The sections while the ranked hits are admitted.
struct Ledger {
    sites: Section<LocationEntry>,
    buildings: Section<LocationEntry>,
    rooms: Section<LocationEntry>,
    pois: Section<LocationEntry>,
    lectures: Section<LectureEntry>,
    events: Section<EventEntry>,
    /// Facets in the order their first hit was admitted.
    order: Vec<ResultFacet>,
}

impl Ledger {
    fn new(limits: &Limits, totals: &FacetTotals, reserved: impl Fn(ResultFacet) -> bool) -> Self {
        Self {
            sites: Section::new(ResultFacet::Sites, limits, totals, &reserved),
            buildings: Section::new(ResultFacet::Buildings, limits, totals, &reserved),
            rooms: Section::new(ResultFacet::Rooms, limits, totals, &reserved),
            pois: Section::new(ResultFacet::Pois, limits, totals, &reserved),
            lectures: Section::new(ResultFacet::Lectures, limits, totals, &reserved),
            events: Section::new(ResultFacet::Events, limits, totals, &reserved),
            order: Vec::with_capacity(FACETS.len()),
        }
    }

    fn tallies(&self) -> [&dyn Tally; 6] {
        [
            &self.sites,
            &self.buildings,
            &self.rooms,
            &self.pois,
            &self.lectures,
            &self.events,
        ]
    }

    fn tallies_mut(&mut self) -> [&mut dyn Tally; 6] {
        [
            &mut self.sites,
            &mut self.buildings,
            &mut self.rooms,
            &mut self.pois,
            &mut self.lectures,
            &mut self.events,
        ]
    }

    /// How many entries all sections show by default so far.
    fn shown(&self) -> usize {
        self.tallies().iter().map(|tally| tally.visible()).sum()
    }

    fn open_reservations(&self) -> usize {
        self.tallies()
            .iter()
            .filter(|tally| tally.awaits_reserved_slot())
            .count()
    }

    fn offer(&mut self, hit: Hit, fits: bool) {
        let facet = hit.facet();
        let Hit {
            document,
            highlighted_name: name,
            ..
        } = hit;
        let admitted = match &document {
            MSHit::Site(geo) => self
                .sites
                .offer(fits, || building_like_entry(geo, &document, name)),
            MSHit::Building(geo) => self
                .buildings
                .offer(fits, || building_like_entry(geo, &document, name)),
            MSHit::Room(geo) => self
                .rooms
                .offer(fits, || room_like_entry(geo, &document, name)),
            MSHit::Poi(geo) => self
                .pois
                .offer(fits, || room_like_entry(geo, &document, name)),
            MSHit::Lecture(lecture) => self.lectures.offer(fits, || lecture_entry(lecture, name)),
            MSHit::Event(event) => self.events.offer(fits, || event_entry(event, name)),
        };
        // Later, lower-ranked hits must not grow how many entries an earlier
        // section shows by default, so a new facet freezes all the others.
        if admitted && !self.order.contains(&facet) {
            for tally in self.tallies_mut() {
                if tally.facet() != facet {
                    tally.freeze();
                }
            }
            self.order.push(facet);
        }
    }

    fn into_sections(self, limits: &Limits) -> Vec<ResultsSection> {
        let Self {
            sites,
            buildings,
            rooms,
            pois,
            lectures,
            events,
            order,
        } = self;
        let mut sections = vec![
            ResultsSection::Sites(sites.into()),
            ResultsSection::Buildings(buildings.into()),
            ResultsSection::Rooms(rooms.into()),
            ResultsSection::Pois(pois.into()),
            ResultsSection::Lectures(lectures.into()),
        ];
        // A zero limit disables the event facet. Like the address section, its
        // section only exists when enabled, so disabled requests keep their
        // pre-facet shape.
        if limits.events_count > 0 {
            sections.push(ResultsSection::Events(events.into()));
        }
        sections.sort_by_key(|section| {
            order
                .iter()
                .position(|facet| *facet == section.facet())
                .unwrap_or(order.len())
        });
        sections
    }
}

/// One section while the ranked hits are admitted.
struct Section<E> {
    facet: ResultFacet,
    limit: usize,
    estimated_total_hits: usize,
    /// Whether the section keeps a visible slot for its top hit.
    reserved: bool,
    entries: Vec<E>,
    /// How many entries the section shows by default, fixed once another
    /// facet's first hit is admitted after its own. Until then, it shows all.
    frozen_visible: Option<usize>,
}

impl<E> Section<E> {
    fn new(
        facet: ResultFacet,
        limits: &Limits,
        totals: &FacetTotals,
        reserved: &impl Fn(ResultFacet) -> bool,
    ) -> Self {
        Self {
            facet,
            limit: limit(limits, facet),
            estimated_total_hits: totals.of(facet),
            reserved: reserved(facet),
            entries: Vec::new(),
            frozen_visible: None,
        }
    }

    /// Admits the entry unless the section is full.
    ///
    /// An entry that neither `fits` the budget nor takes the section's
    /// reserved slot only joins a section that already shows entries, and
    /// then as a hidden one.
    fn offer(&mut self, fits: bool, entry: impl FnOnce() -> E) -> bool {
        if self.entries.len() >= self.limit {
            return false;
        }
        if !fits && !self.awaits_reserved_slot() {
            self.freeze();
            if self.frozen_visible.is_none() {
                return false;
            }
        }
        self.entries.push(entry());
        true
    }
}

/// The bookkeeping every section shares, whatever its entries.
trait Tally {
    fn facet(&self) -> ResultFacet;
    /// How many entries the section shows by default so far.
    fn visible(&self) -> usize;
    fn awaits_reserved_slot(&self) -> bool;
    /// Fixes how many entries the section shows by default, unless it is
    /// empty or already frozen.
    fn freeze(&mut self);
}

impl<E> Tally for Section<E> {
    fn facet(&self) -> ResultFacet {
        self.facet
    }

    fn visible(&self) -> usize {
        self.frozen_visible.unwrap_or(self.entries.len())
    }

    fn awaits_reserved_slot(&self) -> bool {
        self.reserved && self.entries.is_empty()
    }

    fn freeze(&mut self) {
        if self.frozen_visible.is_none() && !self.entries.is_empty() {
            self.frozen_visible = Some(self.entries.len());
        }
    }
}

impl From<Section<LocationEntry>> for LocationSection {
    fn from(section: Section<LocationEntry>) -> Self {
        Self {
            n_visible: section.visible(),
            estimated_total_hits: section.estimated_total_hits,
            entries: section.entries,
        }
    }
}

impl From<Section<LectureEntry>> for LectureSection {
    fn from(section: Section<LectureEntry>) -> Self {
        Self {
            n_visible: section.visible(),
            estimated_total_hits: section.estimated_total_hits,
            entries: section.entries,
        }
    }
}

impl From<Section<EventEntry>> for EventSection {
    fn from(section: Section<EventEntry>) -> Self {
        Self {
            n_visible: section.visible(),
            estimated_total_hits: section.estimated_total_hits,
            entries: section.entries,
        }
    }
}

fn building_like_entry(geo: &GeoMSHit, document: &MSHit, name: String) -> LocationEntry {
    LocationEntry {
        id: geo.room_code.clone(),
        r#type: geo.r#type,
        subtext: geo.type_common_name.clone(),
        hit: Box::new(document.clone()),
        name,
        subtext_bold: None,
        parsed_id: None,
    }
}

fn room_like_entry(geo: &GeoMSHit, document: &MSHit, name: String) -> LocationEntry {
    LocationEntry {
        id: geo.room_code.clone(),
        r#type: geo.r#type,
        subtext: String::new(),
        subtext_bold: Some(geo.arch_name.clone().unwrap_or_default()),
        hit: Box::new(document.clone()),
        name,
        parsed_id: None,
    }
}

/// Build a result entry for a lecture hit.
///
/// `subtext` carries the human `stp_type` label (consistent with how
/// building-like entries surface `type_common_name`), while the bilingual
/// titles and next occurrence are exposed as dedicated fields for clients that
/// render the richer lecture row.
fn lecture_entry(lecture: &LectureMSHit, name: String) -> LectureEntry {
    LectureEntry {
        id: lecture.ms_id.clone(),
        subtext: lecture.type_common_name.clone(),
        name,
        title_de: lecture.title_de.clone(),
        title_en: lecture.title_en.clone(),
        next_occurrence_at: lecture.next_occurrence_at,
        upcoming: lecture.upcoming.clone(),
    }
}

/// Build a result entry for an event hit.
///
/// Beyond the highlighted `name`, the entry is a 1:1 copy of the stored
/// document: every field is part of the proposal-form pre-fill payload.
fn event_entry(event: &EventMSHit, name: String) -> EventEntry {
    EventEntry {
        id: event.ms_id.clone(),
        name,
        description: event.description.clone(),
        starts_at: event.starts_at,
        ends_at: event.ends_at,
        lat: event.coords.lat,
        lon: event.coords.lng,
        organising_org_id: event.organising_org_id,
        image: event.image.clone(),
        image_author: event.image_author.clone(),
        image_thumb_offset: event.image_thumb_offset,
        image_header_offset: event.image_header_offset,
    }
}

/// Whether every word of `query` is matched without a typo somewhere in the hit's name.
///
/// Meilisearch cuts a prefix match to the typed part but spans a typo match over the
/// whole name word, so a typo never equals the query word while the word being typed does.
/// Case and diacritics are folded like the index folds them.
fn matches_every_word(raw_name: &str, matches: &[Range<usize>], query: &str) -> bool {
    let name_words: Vec<String> = matches
        .iter()
        .filter_map(|m| raw_name.get(m.clone()))
        .flat_map(words_of)
        .collect();
    let mut words = words_of(query).peekable();
    words.peek().is_some() && words.all(|word| name_words.contains(&word))
}

fn words_of(text: &str) -> impl Iterator<Item = String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(folded)
}

fn folded(text: &str) -> String {
    text.nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase()
}

#[cfg(test)]
mod tests {
    use pretty_assertions::assert_eq;

    use super::*;
    use crate::search_executor::test::{
        garnix_event_document, geo_document, lecture_document, render_visibility, rooms_named,
    };

    /// A hit whose name the query matched at the first occurrence of each of `matched`.
    fn hit(document: serde_json::Value, matched: &[&str]) -> Hit {
        let document: MSHit = serde_json::from_value(document).unwrap();
        let name = document.name().to_owned();
        let name_matches = matched
            .iter()
            .map(|word| {
                let start = name.find(word).unwrap();
                start..start + word.len()
            })
            .collect();
        Hit::new(document, name, name_matches)
    }

    /// `count` numbered rooms named `name`, each matched by every word of it.
    fn rooms(name: &str, count: usize) -> impl Iterator<Item = Hit> {
        let words: Vec<&str> = name.split_whitespace().collect();
        rooms_named(name, count).map(move |document| hit(document, &words))
    }

    /// Fifteen rooms that every word of `Kobaltlabor Süd` matches, outranking `lowest`.
    fn rooms_above(lowest: Hit, totals: FacetTotals) -> Ranking {
        let mut window: Vec<Hit> = rooms("Kobaltlabor Süd", 15).collect();
        window.push(lowest);
        Ranking::new(window, totals)
    }

    /// Adds the top hits the policy asks for, in the order the Meilisearch adapter adds them.
    fn top_up(ranking: &mut Ranking, limits: &Limits, mut top_hits: Vec<Hit>) {
        let fetched = ranking
            .facets_to_top_up(limits)
            .into_iter()
            .filter_map(|facet| {
                let index = top_hits.iter().position(|hit| hit.facet() == facet)?;
                Some(top_hits.remove(index))
            })
            .collect();
        ranking.top_up(fetched);
    }

    fn render(ranking: Ranking, limits: &Limits, query: &str) -> String {
        render_visibility(&ranking.into_sections(limits, query))
    }

    #[test]
    fn rooms_fill_the_budget_when_only_rooms_match() {
        let ranking = Ranking::new(
            rooms("Kobaltlabor Süd", 15).collect(),
            FacetTotals {
                rooms: 15,
                ..FacetTotals::default()
            },
        );
        insta::assert_snapshot!(render(ranking, &Limits::default(), "Kobaltlabor Süd"), @"Rooms     hits=15  visible=[R.000, R.001, R.002, R.003, R.004, R.005, R.006, R.007, R.008, R.009] hidden=0");
    }

    fn rooms_above_a_building() -> Ranking {
        let building = hit(
            geo_document("building", "KB", "Kobaltlabor"),
            &["Kobaltlabor"],
        );
        let totals = FacetTotals {
            buildings: 1,
            rooms: 15,
            ..FacetTotals::default()
        };
        rooms_above(building, totals)
    }

    #[test]
    fn a_building_below_the_room_budget_stays_visible() {
        insta::assert_snapshot!(render(rooms_above_a_building(), &Limits::default(), "Kobaltlabor Süd"), @"
        Rooms     hits=15  visible=[R.000, R.001, R.002, R.003, R.004, R.005, R.006, R.007, R.008] hidden=1
        Buildings hits=1   visible=[KB] hidden=0
        ");
    }

    #[test]
    fn a_facet_without_a_limit_keeps_no_slot() {
        let limits = Limits {
            buildings_count: 0,
            ..Limits::default()
        };
        insta::assert_snapshot!(render(rooms_above_a_building(), &limits, "Kobaltlabor Süd"), @"
        Rooms     hits=15  visible=[R.000, R.001, R.002, R.003, R.004, R.005, R.006, R.007, R.008, R.009] hidden=0
        Buildings hits=1   visible=[] hidden=0
        ");
    }

    fn rooms_above_a_lecture(name: &str, matched: &[&str]) -> Ranking {
        let totals = FacetTotals {
            rooms: 15,
            lectures: 1,
            ..FacetTotals::default()
        };
        rooms_above(hit(lecture_document("KL", name), matched), totals)
    }

    #[test]
    fn a_lecture_named_by_every_word_stays_visible() {
        let ranking = rooms_above_a_lecture("Kobaltlabor Süd", &["Kobaltlabor", "Süd"]);
        insta::assert_snapshot!(render(ranking, &Limits::default(), "Kobaltlabor Süd"), @"
        Rooms     hits=15  visible=[R.000, R.001, R.002, R.003, R.004, R.005, R.006, R.007, R.008] hidden=1
        Lectures  hits=1   visible=[lecture_KL] hidden=0
        ");
    }

    #[test]
    fn a_lecture_missing_a_word_leaves_the_budget_to_rooms() {
        let ranking = rooms_above_a_lecture("Kobaltlabor Praktikum", &["Kobaltlabor"]);
        insta::assert_snapshot!(render(ranking, &Limits::default(), "Kobaltlabor Süd"), @"
        Rooms     hits=15  visible=[R.000, R.001, R.002, R.003, R.004, R.005, R.006, R.007, R.008, R.009] hidden=0
        Lectures  hits=1   visible=[] hidden=0
        ");
    }

    fn rooms_above_a_poi(name: &str, matched: &[&str]) -> Ranking {
        let totals = FacetTotals {
            rooms: 15,
            pois: 1,
            ..FacetTotals::default()
        };
        rooms_above(hit(geo_document("poi", "KP", name), matched), totals)
    }

    #[test]
    fn a_poi_named_by_every_word_stays_visible() {
        let ranking = rooms_above_a_poi("Kobaltlabor Süd", &["Kobaltlabor", "Süd"]);
        insta::assert_snapshot!(render(ranking, &Limits::default(), "Kobaltlabor Süd"), @"
        Rooms     hits=15  visible=[R.000, R.001, R.002, R.003, R.004, R.005, R.006, R.007, R.008] hidden=1
        Pois      hits=1   visible=[KP] hidden=0
        ");
    }

    #[test]
    fn a_poi_missing_a_word_leaves_the_budget_to_rooms() {
        let ranking = rooms_above_a_poi("Fundbüro Kobaltlabor", &["Kobaltlabor"]);
        insta::assert_snapshot!(render(ranking, &Limits::default(), "Kobaltlabor Süd"), @"
        Rooms     hits=15  visible=[R.000, R.001, R.002, R.003, R.004, R.005, R.006, R.007, R.008, R.009] hidden=0
        Pois      hits=1   visible=[] hidden=0
        ");
    }

    /// Each facet capped at the whole budget of `count`.
    fn budget_of(count: usize) -> Limits {
        Limits {
            total_count: count,
            sites_count: count,
            buildings_count: count,
            rooms_count: count,
            pois_count: count,
            lectures_count: count,
            events_count: 0,
        }
    }

    /// 130 rooms named `Zephyrhalle Nord` outrank a site and a building named
    /// `Zephyrhalle`, so a window of `window` hits only holds rooms.
    fn rooms_above_a_site_and_a_building(window: usize, limits: &Limits) -> Ranking {
        let totals = FacetTotals {
            sites: 1,
            buildings: 1,
            rooms: 130,
            ..FacetTotals::default()
        };
        let mut ranking = Ranking::new(rooms("Zephyrhalle Nord", window).collect(), totals);
        let top_hits = vec![
            hit(geo_document("site", "ZS", "Zephyrhalle"), &["Zephyrhalle"]),
            hit(
                geo_document("building", "ZB", "Zephyrhalle"),
                &["Zephyrhalle"],
            ),
        ];
        top_up(&mut ranking, limits, top_hits);
        ranking
    }

    #[test]
    fn a_tight_budget_shows_the_best_hit_first() {
        let limits = budget_of(2);
        let ranking = rooms_above_a_site_and_a_building(40, &limits);
        insta::assert_snapshot!(render(ranking, &limits, "Zephyrhalle Nord"), @"
        Rooms     hits=130 visible=[R.000] hidden=1
        Sites     hits=1   visible=[ZS] hidden=0
        Buildings hits=1   visible=[] hidden=0
        ");

        let limits = budget_of(1);
        let ranking = rooms_above_a_site_and_a_building(20, &limits);
        insta::assert_snapshot!(render(ranking, &limits, "Zephyrhalle Nord"), @"
        Rooms     hits=130 visible=[R.000] hidden=0
        Sites     hits=1   visible=[] hidden=0
        Buildings hits=1   visible=[] hidden=0
        ");

        let limits = budget_of(0);
        let ranking = rooms_above_a_site_and_a_building(0, &limits);
        insta::assert_snapshot!(render(ranking, &limits, "Zephyrhalle Nord"), @"
        Sites     hits=1   visible=[] hidden=0
        Buildings hits=1   visible=[] hidden=0
        Rooms     hits=130 visible=[] hidden=0
        ");
    }

    #[test]
    fn a_section_shows_no_more_entries_once_a_later_facet_shows_one() {
        let mut window: Vec<Hit> = rooms("Kobaltlabor Süd", 3).collect();
        window.insert(
            2,
            hit(
                geo_document("building", "KB", "Kobaltlabor"),
                &["Kobaltlabor"],
            ),
        );
        let totals = FacetTotals {
            buildings: 1,
            rooms: 3,
            ..FacetTotals::default()
        };
        let ranking = Ranking::new(window, totals);
        insta::assert_snapshot!(render(ranking, &Limits::default(), "Kobaltlabor Süd"), @"
        Rooms     hits=3   visible=[R.000, R.001] hidden=1
        Buildings hits=1   visible=[KB] hidden=0
        ");
    }

    #[test]
    fn sections_lead_in_the_order_of_their_best_hit() {
        let window = vec![
            hit(geo_document("poi", "P", "Kobaltlabor"), &["Kobaltlabor"]),
            hit(geo_document("room", "R", "Kobaltlabor"), &["Kobaltlabor"]),
            hit(geo_document("site", "S", "Kobaltlabor"), &["Kobaltlabor"]),
        ];
        let totals = FacetTotals {
            sites: 1,
            buildings: 1,
            rooms: 1,
            pois: 1,
            lectures: 1,
            events: 0,
        };
        let ranking = Ranking::new(window, totals);
        insta::assert_snapshot!(render(ranking, &Limits::default(), "Kobaltlabor"), @"
        Pois      hits=1   visible=[P] hidden=0
        Rooms     hits=1   visible=[R] hidden=0
        Sites     hits=1   visible=[S] hidden=0
        Buildings hits=1   visible=[] hidden=0
        Lectures  hits=1   visible=[] hidden=0
        ");
    }

    #[test]
    fn the_events_section_only_exists_while_the_event_facet_is_enabled() {
        let facets = |limits: &Limits| {
            let event = hit(garnix_event_document(), &["GARNIX"]);
            let totals = FacetTotals {
                events: 1,
                ..FacetTotals::default()
            };
            Ranking::new(vec![event], totals)
                .into_sections(limits, "garnix")
                .iter()
                .map(ResultsSection::facet)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            facets(&Limits::default()),
            [
                ResultFacet::Sites,
                ResultFacet::Buildings,
                ResultFacet::Rooms,
                ResultFacet::Pois,
                ResultFacet::Lectures,
            ]
        );
        let enabled = Limits {
            events_count: 5,
            ..Limits::default()
        };
        assert_eq!(
            facets(&enabled),
            [
                ResultFacet::Events,
                ResultFacet::Sites,
                ResultFacet::Buildings,
                ResultFacet::Rooms,
                ResultFacet::Pois,
                ResultFacet::Lectures,
            ]
        );
    }

    #[test]
    fn facets_that_may_keep_a_slot_are_topped_up_when_the_window_misses_them() {
        let totals = FacetTotals {
            sites: 1,
            buildings: 1,
            rooms: 130,
            pois: 1,
            lectures: 1,
            events: 1,
        };
        let ranking = Ranking::new(rooms("Zephyrhalle Nord", 4).collect(), totals);
        let limits = Limits {
            events_count: 5,
            ..Limits::default()
        };
        assert_eq!(
            ranking.facets_to_top_up(&limits),
            [
                ResultFacet::Sites,
                ResultFacet::Buildings,
                ResultFacet::Pois,
                ResultFacet::Lectures,
            ]
        );
    }

    #[test]
    fn a_facet_with_a_window_hit_no_hits_or_no_limit_needs_no_top_up() {
        let mut window: Vec<Hit> = rooms("Zephyrhalle Nord", 4).collect();
        window.push(hit(
            geo_document("building", "ZB", "Zephyrhalle"),
            &["Zephyrhalle"],
        ));
        let totals = FacetTotals {
            sites: 0,
            buildings: 1,
            rooms: 130,
            pois: 1,
            lectures: 1,
            events: 0,
        };
        let ranking = Ranking::new(window, totals);
        let limits = Limits {
            lectures_count: 0,
            ..Limits::default()
        };
        assert_eq!(ranking.facets_to_top_up(&limits), [ResultFacet::Pois]);
    }

    #[test]
    fn a_top_hit_beyond_the_window_only_takes_a_reserved_slot() {
        let limits = Limits {
            rooms_count: 2,
            ..Limits::default()
        };
        let render_with_poi = |name: &str, matched: &[&str]| {
            let totals = FacetTotals {
                rooms: 130,
                pois: 1,
                ..FacetTotals::default()
            };
            let mut ranking = Ranking::new(rooms("Zephyrhalle Nord", 10).collect(), totals);
            top_up(
                &mut ranking,
                &limits,
                vec![hit(geo_document("poi", "FZ", name), matched)],
            );
            render(ranking, &limits, "Zephyrhalle Nord")
        };
        insta::assert_snapshot!(render_with_poi("Fundbüro Zephyrhalle", &["Zephyrhalle"]), @"
        Rooms     hits=130 visible=[R.000, R.001] hidden=0
        Pois      hits=1   visible=[] hidden=0
        ");
        insta::assert_snapshot!(render_with_poi("Zephyrhalle Nord", &["Zephyrhalle", "Nord"]), @"
        Rooms     hits=130 visible=[R.000, R.001] hidden=0
        Pois      hits=1   visible=[FZ] hidden=0
        ");
    }

    fn span(start: usize, length: usize) -> Range<usize> {
        start..start + length
    }

    #[test]
    fn every_word_matched_passes_the_gate() {
        let matches = [span(0, 8), span(9, 10)];
        assert!(matches_every_word(
            "Diskrete Strukturen",
            &matches,
            "diskrete strukturen"
        ));
    }

    #[test]
    fn the_typed_prefix_of_a_word_passes_the_gate() {
        let matches = [span(0, 8), span(9, 5)];
        assert!(matches_every_word(
            "Diskrete Strukturen",
            &matches,
            "diskrete struk"
        ));
    }

    #[test]
    fn a_typo_match_fails_the_gate() {
        let matches = [span(3, 5)];
        assert!(!matches_every_word("QP:Mental Health", &matches, "mensa"));
    }

    #[test]
    fn a_word_without_a_match_fails_the_gate() {
        let matches = [span(11, 2)];
        assert!(!matches_every_word("Fundbüro (MW)", &matches, "MW 1801"));
    }

    #[test]
    fn punctuation_in_the_query_separates_words() {
        let matches = [span(0, 10), span(12, 11)];
        assert!(matches_every_word(
            "Grundlagen: Algorithmen",
            &matches,
            "grundlagen:algorithmen"
        ));
    }

    #[test]
    fn a_span_over_several_words_matches_each_of_them() {
        let matches = [span(0, 19)];
        assert!(matches_every_word(
            "Kobaltlabor (KB0007)",
            &matches,
            "Kobaltlabor KB0007"
        ));
    }

    #[test]
    fn a_word_typed_without_its_umlaut_passes_the_gate() {
        let matches = [span(0, 9)];
        assert!(matches_every_word(
            "Fundbüro (Physik)",
            &matches,
            "fundburo"
        ));
    }

    #[test]
    fn a_query_without_words_fails_the_gate() {
        assert!(!matches_every_word("Analysis 1", &[span(0, 8)], " - "));
    }
}
