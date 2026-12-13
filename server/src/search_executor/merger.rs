use std::collections::HashMap;

use meilisearch_sdk::search::SearchResult;

use super::ResultFacet;
use super::highlight::{HighlightContext, highlighted_name_for_hit, name_matches_every_word};
use crate::external::meilisearch::{
    BUILDING_FACET, EVENT_FACET, EventMSHit, FACET_FIELD, GeoMSHit, LECTURE_FACET, LectureMSHit,
    MSHit, POI_FACET, ROOM_FACET, SITE_FACET,
};
use crate::routes::search::Limits;

pub(super) struct MergedSections {
    pub(super) sites: super::LocationSection,
    pub(super) buildings: super::LocationSection,
    pub(super) rooms: super::LocationSection,
    pub(super) pois: super::LocationSection,
    pub(super) lectures: super::LectureSection,
    pub(super) events: super::EventSection,
    /// Facets in the order their first hit appeared in the ranked Meilisearch
    /// results. Facets that never received a hit are not included.
    pub(super) facet_order: Vec<ResultFacet>,
}

/// Shared handle over a section body's visible-count bookkeeping, so the
/// freeze/finalize helpers work uniformly across the location and lecture
/// section types.
trait SectionVisibility {
    type Entry;
    fn push(&mut self, entry: Self::Entry);
    fn entries_len(&self) -> usize;
    fn n_visible(&self) -> usize;
    fn set_n_visible(&mut self, n: usize);
}

impl SectionVisibility for super::LocationSection {
    type Entry = super::LocationEntry;
    fn push(&mut self, entry: Self::Entry) {
        self.entries.push(entry);
    }
    fn entries_len(&self) -> usize {
        self.entries.len()
    }
    fn n_visible(&self) -> usize {
        self.n_visible
    }
    fn set_n_visible(&mut self, n: usize) {
        self.n_visible = n;
    }
}

impl SectionVisibility for super::LectureSection {
    type Entry = super::LectureEntry;
    fn push(&mut self, entry: Self::Entry) {
        self.entries.push(entry);
    }
    fn entries_len(&self) -> usize {
        self.entries.len()
    }
    fn n_visible(&self) -> usize {
        self.n_visible
    }
    fn set_n_visible(&mut self, n: usize) {
        self.n_visible = n;
    }
}

impl SectionVisibility for super::EventSection {
    type Entry = super::EventEntry;
    fn push(&mut self, entry: Self::Entry) {
        self.entries.push(entry);
    }
    fn entries_len(&self) -> usize {
        self.entries.len()
    }
    fn n_visible(&self) -> usize {
        self.n_visible
    }
    fn set_n_visible(&mut self, n: usize) {
        self.n_visible = n;
    }
}

#[tracing::instrument(skip(hits, beyond_window, facet_distribution, highlight))]
pub(super) fn merge_search_results(
    limits: &Limits,
    query: &str,
    hits: &[SearchResult<MSHit>],
    beyond_window: &[SearchResult<MSHit>],
    facet_distribution: Option<&HashMap<String, HashMap<String, usize>>>,
    highlight: &HighlightContext<'_>,
) -> MergedSections {
    let totals = facet_totals(facet_distribution);

    let mut sites = empty_location_section(totals.sites);
    let mut buildings = empty_location_section(totals.buildings);
    let mut rooms = empty_location_section(totals.rooms);
    let mut pois = empty_location_section(totals.pois);
    let mut lectures = super::LectureSection {
        entries: Vec::new(),
        n_visible: 0,
        estimated_total_hits: totals.lectures,
    };
    let mut events = super::EventSection {
        entries: Vec::new(),
        n_visible: 0,
        estimated_total_hits: totals.events,
    };
    let mut facet_order: Vec<ResultFacet> = Vec::with_capacity(6);
    let reserved = Reservations::new(limits, query, hits, beyond_window);

    // The visible count of any facet that already has hits is frozen the
    // moment a *new* facet's first hit appears in the ranking. This preserves
    // the original two-section behavior (later, lower-ranked hits don't
    // retroactively expand the default visible count of an earlier section).
    let ranked = hits.iter().map(|hit| (hit, true));
    for (hit, in_window) in ranked.chain(beyond_window.iter().map(|hit| (hit, false))) {
        let cap = active_count(&sites)
            + active_count(&buildings)
            + active_count(&rooms)
            + active_count(&pois)
            + active_count(&lectures)
            + active_count(&events);
        if cap >= limits.total_count {
            break;
        }
        let starved = reserved.left_open(&sites, &buildings, &pois, &lectures);
        let fits = in_window && (cap == 0 || cap + starved.count() < limits.total_count);

        // Each facet is its own hit variant, so the entry is pushed straight
        // into its concretely-typed section. A hit that is not admitted is
        // dropped without ending the over-fetched ranking early. Pushing before
        // the freeze bookkeeping is sound: freezing only touches *prior*
        // facets, never the one this hit lands in.
        let admitted = match &hit.result {
            MSHit::Site(geo) => try_push(
                &mut sites,
                limits.sites_count,
                fits || starved.sites,
                || make_building_like_entry(geo, hit, highlight),
            )
            .then_some(ResultFacet::Sites),
            MSHit::Building(geo) => try_push(
                &mut buildings,
                limits.buildings_count,
                fits || starved.buildings,
                || make_building_like_entry(geo, hit, highlight),
            )
            .then_some(ResultFacet::Buildings),
            MSHit::Room(geo) => try_push(&mut rooms, limits.rooms_count, fits, || {
                make_room_like_entry(geo, hit, highlight)
            })
            .then_some(ResultFacet::Rooms),
            MSHit::Poi(geo) => try_push(&mut pois, limits.pois_count, fits || starved.pois, || {
                make_room_like_entry(geo, hit, highlight)
            })
            .then_some(ResultFacet::Pois),
            MSHit::Lecture(lecture) => try_push(
                &mut lectures,
                limits.lectures_count,
                fits || starved.lectures,
                || make_lecture_entry(lecture, hit, highlight),
            )
            .then_some(ResultFacet::Lectures),
            MSHit::Event(event) => try_push(&mut events, limits.events_count, fits, || {
                make_event_entry(event, hit, highlight)
            })
            .then_some(ResultFacet::Events),
        };
        let Some(facet) = admitted else {
            continue;
        };

        if !facet_order.contains(&facet) {
            for prior in &facet_order {
                match prior {
                    ResultFacet::Sites => freeze_if_first(&mut sites),
                    ResultFacet::Buildings => freeze_if_first(&mut buildings),
                    ResultFacet::Rooms => freeze_if_first(&mut rooms),
                    ResultFacet::Pois => freeze_if_first(&mut pois),
                    ResultFacet::Lectures => freeze_if_first(&mut lectures),
                    ResultFacet::Events => freeze_if_first(&mut events),
                    ResultFacet::Addresses => {}
                }
            }
            facet_order.push(facet);
        }
    }

    // Sections that never got their visible count frozen show all collected
    // entries by default.
    finalize_visible(&mut sites);
    finalize_visible(&mut buildings);
    finalize_visible(&mut rooms);
    finalize_visible(&mut pois);
    finalize_visible(&mut lectures);
    finalize_visible(&mut events);

    MergedSections {
        sites,
        buildings,
        rooms,
        pois,
        lectures,
        events,
        facet_order,
    }
}

#[expect(
    clippy::struct_excessive_bools,
    reason = "each flag is one facet's slot, not a state of the merger"
)]
struct Reservations {
    sites: bool,
    buildings: bool,
    pois: bool,
    lectures: bool,
}

impl Reservations {
    /// POIs and lectures only reserve when their top hit's name holds every query
    /// word, as room searches match them by chance.
    fn new(
        limits: &Limits,
        query: &str,
        hits: &[SearchResult<MSHit>],
        beyond_window: &[SearchResult<MSHit>],
    ) -> Self {
        let top_hit = |facet: &str| {
            hits.iter()
                .chain(beyond_window)
                .find(|hit| hit.result.facet() == facet)
        };
        let named_by_query =
            |facet: &str| top_hit(facet).is_some_and(|hit| name_matches_every_word(hit, query));
        Self {
            sites: limits.sites_count > 0 && top_hit(SITE_FACET).is_some(),
            buildings: limits.buildings_count > 0 && top_hit(BUILDING_FACET).is_some(),
            pois: limits.pois_count > 0 && named_by_query(POI_FACET),
            lectures: limits.lectures_count > 0 && named_by_query(LECTURE_FACET),
        }
    }

    fn left_open(
        &self,
        sites: &super::LocationSection,
        buildings: &super::LocationSection,
        pois: &super::LocationSection,
        lectures: &super::LectureSection,
    ) -> Self {
        Self {
            sites: self.sites && sites.entries.is_empty(),
            buildings: self.buildings && buildings.entries.is_empty(),
            pois: self.pois && pois.entries.is_empty(),
            lectures: self.lectures && lectures.entries.is_empty(),
        }
    }

    fn count(&self) -> usize {
        [self.sites, self.buildings, self.pois, self.lectures]
            .into_iter()
            .filter(|reserved| *reserved)
            .count()
    }
}

/// Freeze the visible count of a higher-priority section the first time a
/// lower-priority hit lands. No-op if the section is empty (it stays at 0)
/// or already frozen.
fn freeze_if_first<S: SectionVisibility>(section: &mut S) {
    if section.n_visible() == 0 && section.entries_len() > 0 {
        section.set_n_visible(section.entries_len());
    }
}

/// Pushes the entry unless `section` already holds `limit` entries.
///
/// An entry that does not `fit` the budget left over by the open reservations
/// freezes the section, so it only joins as a hidden entry.
fn try_push<S: SectionVisibility>(
    section: &mut S,
    limit: usize,
    fits: bool,
    entry: impl FnOnce() -> S::Entry,
) -> bool {
    if section.entries_len() >= limit {
        return false;
    }
    if !fits {
        freeze_if_first(section);
        if section.n_visible() == 0 {
            return false;
        }
    }
    section.push(entry());
    true
}

fn finalize_visible<S: SectionVisibility>(section: &mut S) {
    if section.n_visible() == 0 {
        section.set_n_visible(section.entries_len());
    }
}

fn active_count<S: SectionVisibility>(section: &S) -> usize {
    if section.n_visible() == 0 {
        section.entries_len()
    } else {
        section.n_visible()
    }
}

fn empty_location_section(estimated_total_hits: usize) -> super::LocationSection {
    super::LocationSection {
        entries: Vec::new(),
        n_visible: 0,
        estimated_total_hits,
    }
}

fn make_building_like_entry(
    geo: &GeoMSHit,
    hit: &SearchResult<MSHit>,
    highlight: &HighlightContext<'_>,
) -> super::LocationEntry {
    let name = highlighted_name_for_hit(hit, highlight);
    super::LocationEntry {
        id: geo.room_code.clone(),
        r#type: geo.r#type,
        subtext: geo.type_common_name.clone(),
        hit: Box::new(hit.result.clone()),
        name,
        subtext_bold: None,
        parsed_id: None,
    }
}

fn make_room_like_entry(
    geo: &GeoMSHit,
    hit: &SearchResult<MSHit>,
    highlight: &HighlightContext<'_>,
) -> super::LocationEntry {
    let name = highlighted_name_for_hit(hit, highlight);
    super::LocationEntry {
        id: geo.room_code.clone(),
        r#type: geo.r#type,
        subtext: String::new(),
        subtext_bold: Some(geo.arch_name.clone().unwrap_or_default()),
        hit: Box::new(hit.result.clone()),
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
fn make_lecture_entry(
    lecture: &LectureMSHit,
    hit: &SearchResult<MSHit>,
    highlight: &HighlightContext<'_>,
) -> super::LectureEntry {
    let name = highlighted_name_for_hit(hit, highlight);
    super::LectureEntry {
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
fn make_event_entry(
    event: &EventMSHit,
    hit: &SearchResult<MSHit>,
    highlight: &HighlightContext<'_>,
) -> super::EventEntry {
    let name = highlighted_name_for_hit(hit, highlight);
    super::EventEntry {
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

#[derive(Default)]
struct FacetTotals {
    sites: usize,
    buildings: usize,
    rooms: usize,
    pois: usize,
    lectures: usize,
    events: usize,
}

fn facet_totals(distribution: Option<&HashMap<String, HashMap<String, usize>>>) -> FacetTotals {
    let Some(facet) = distribution.and_then(|d| d.get(FACET_FIELD)) else {
        return FacetTotals::default();
    };
    FacetTotals {
        sites: facet.get(SITE_FACET).copied().unwrap_or(0),
        buildings: facet.get(BUILDING_FACET).copied().unwrap_or(0),
        rooms: facet.get(ROOM_FACET).copied().unwrap_or(0),
        pois: facet.get(POI_FACET).copied().unwrap_or(0),
        lectures: facet.get(LECTURE_FACET).copied().unwrap_or(0),
        events: facet.get(EVENT_FACET).copied().unwrap_or(0),
    }
}
