use meilisearch_sdk::search::{MatchRange, SearchResult};
use unicode_normalization::UnicodeNormalization as _;
use unicode_normalization::char::is_combining_mark;

use crate::external::meilisearch::MSHit;

pub(super) struct HighlightContext<'a> {
    pub query: &'a str,
    pub pre: &'a str,
    pub post: &'a str,
}

pub(super) fn highlighted_name_for_hit(
    hit: &SearchResult<MSHit>,
    ctx: &HighlightContext<'_>,
) -> String {
    let raw = hit.result.name().to_string();
    let Some(positions) = hit.matches_position.as_ref() else {
        return raw;
    };
    let Some(name_matches) = positions.get("name") else {
        return raw;
    };
    rebuild_highlighted_name(
        hit.result.name(),
        name_matches,
        ctx.query,
        ctx.pre,
        ctx.post,
    )
}

/// Whether every word of `query` is matched without a typo somewhere in the hit's name.
///
/// Meilisearch cuts a prefix match to the typed part but spans a typo match over the
/// whole name word, so a typo never equals the query word while the word being typed does.
/// Case and diacritics are folded like the index folds them.
pub(super) fn name_matches_every_word(hit: &SearchResult<MSHit>, query: &str) -> bool {
    let Some(name_matches) = hit
        .matches_position
        .as_ref()
        .and_then(|positions| positions.get("name"))
    else {
        return false;
    };
    matches_every_word(hit.result.name(), name_matches, query)
}

fn matches_every_word(raw_name: &str, matches: &[MatchRange], query: &str) -> bool {
    let name_words: Vec<String> = matches
        .iter()
        .filter_map(|m| raw_name.get(m.start..m.start.saturating_add(m.length)))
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

/// Strip highlight tags from spans that Meilisearch only reached via typo
/// tolerance, so the rendered hit doesn't misrepresent a near-match as exact
/// (issue #513). Spans that are an exact substring of the query or a prefix
/// match retain their tags.
pub(super) fn rebuild_highlighted_name(
    raw_name: &str,
    matches: &[MatchRange],
    query: &str,
    pre: &str,
    post: &str,
) -> String {
    let query_lower = query.to_lowercase();
    let query_tokens: Vec<&str> = query_lower.split_whitespace().collect();
    let mut out = String::with_capacity(raw_name.len());
    let mut cursor = 0usize;
    for m in matches {
        if m.indices.as_ref().is_some_and(|i| !i.is_empty()) {
            continue;
        }
        let start = m.start;
        let end = m.start.saturating_add(m.length);
        if start < cursor || end > raw_name.len() {
            continue;
        }
        let Some(span) = raw_name.get(start..end) else {
            continue;
        };
        out.push_str(raw_name.get(cursor..start).unwrap_or_default());
        if span_matches_query(span, &query_lower, &query_tokens) {
            out.push_str(pre);
            out.push_str(span);
            out.push_str(post);
        } else {
            out.push_str(span);
        }
        cursor = end;
    }
    out.push_str(raw_name.get(cursor..).unwrap_or_default());
    out
}

fn span_matches_query(span: &str, query_lower: &str, query_tokens: &[&str]) -> bool {
    // Issue #513 is about numeric/alphanumeric IDs being typo-tolerated and
    // shown as if exact. Spans without digits are almost always legitimate
    // text matches (synonyms like `tb` -> `Bibliothek`, typos like `pyhsik` ->
    // `Physik`, prefix matches like `PH` -> `Physik`) where the highlight is
    // user-helpful even if not strictly verbatim.
    if !span.chars().any(|c| c.is_ascii_digit()) {
        return true;
    }
    let span_lower = span.to_lowercase();
    if query_lower.contains(&span_lower) {
        return true;
    }
    query_tokens
        .iter()
        .any(|tok| !tok.is_empty() && span_lower.starts_with(tok))
}

#[cfg(test)]
mod tests {
    use super::*;
    use pretty_assertions::assert_eq;

    #[test]
    fn single_exact_match_is_wrapped_in_tags() {
        let raw = "Hauptgebaeude";
        let matches = vec![MatchRange {
            start: 0,
            length: 13,
            indices: None,
        }];
        let out = rebuild_highlighted_name(raw, &matches, "Hauptgebaeude", "<em>", "</em>");
        assert_eq!(out, "<em>Hauptgebaeude</em>");
    }

    #[test]
    fn prefix_match_keeps_full_word_highlight() {
        let raw = "Physik";
        let matches = vec![MatchRange {
            start: 0,
            length: 6,
            indices: None,
        }];
        let out = rebuild_highlighted_name(raw, &matches, "PH 5101 PH5101", "<em>", "</em>");
        assert_eq!(out, "<em>Physik</em>");
    }

    #[test]
    fn alphabetic_synonym_match_keeps_highlight() {
        // `tb` is configured as a synonym for `Bibliothek` in
        // server/src/setup/search_synonyms.yaml. The expanded match is
        // legitimate and the highlight communicates that fact.
        let raw = "Bibliothek";
        let matches = vec![MatchRange {
            start: 0,
            length: 10,
            indices: None,
        }];
        let out = rebuild_highlighted_name(raw, &matches, "tb innenstadt", "<em>", "</em>");
        assert_eq!(out, "<em>Bibliothek</em>");
    }

    #[test]
    fn empty_matches_returns_raw_name() {
        let raw = "Innenhof";
        let out = rebuild_highlighted_name(raw, &[], "garten", "<em>", "</em>");
        assert_eq!(out, "Innenhof");
    }

    #[test]
    fn case_difference_still_counts_as_exact() {
        let raw = "MW1801";
        let matches = vec![MatchRange {
            start: 0,
            length: 2,
            indices: None,
        }];
        let out = rebuild_highlighted_name(raw, &matches, "mw", "<em>", "</em>");
        assert_eq!(out, "<em>MW</em>1801");
    }

    #[test]
    fn mixed_exact_and_typo_spans_preserve_only_exact_tags() {
        let raw = "5511.01.234";
        let matches = vec![
            MatchRange {
                start: 0,
                length: 4,
                indices: None,
            },
            MatchRange {
                start: 5,
                length: 2,
                indices: None,
            },
            MatchRange {
                start: 8,
                length: 3,
                indices: None,
            },
        ];
        let out = rebuild_highlighted_name(raw, &matches, "5510.01.234", "<em>", "</em>");
        assert_eq!(out, "5511.<em>01</em>.<em>234</em>");
    }

    #[test]
    fn typo_match_is_emitted_without_tags() {
        let raw = "5511";
        let matches = vec![MatchRange {
            start: 0,
            length: 4,
            indices: None,
        }];
        let out = rebuild_highlighted_name(raw, &matches, "5510", "<em>", "</em>");
        assert_eq!(out, "5511");
    }

    fn span(start: usize, length: usize) -> MatchRange {
        MatchRange {
            start,
            length,
            indices: None,
        }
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
