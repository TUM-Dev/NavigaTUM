use logos::Logos as _;
use std::fmt::{self, Debug, Formatter};
use tracing::warn;

use super::lexer::Token;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TextToken {
    Text(String),
    SplittableText((String, String)),
}

#[derive(Clone, Default, PartialEq, Eq)]
pub struct ParsedQuery {
    pub tokens: Vec<TextToken>,
}

impl Debug for ParsedQuery {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        f.debug_struct("ParsedQuery")
            .field("tokens", &self.tokens)
            .finish()
    }
}

/// Normalises a room code like `H.003` that was typed with a mis-remembered number
/// of leading zeros (`H.03`, `H.0003`) to the zero-stripped form Meilisearch treats as
/// canonical (`H.3`). Purely numeric tokens are left untouched, because leading zeros
/// are significant in architect names (`00.01.001`) and ids (`5604.00.011`) - stripping
/// them there loses the match.
fn strip_room_code_leading_zeros(token: &str) -> String {
    if !token.starts_with(|c: char| c.is_ascii_alphabetic()) {
        return token.to_string();
    }
    let mut out = String::with_capacity(token.len());
    let mut chars = token.chars().peekable();
    while let Some(c) = chars.next() {
        if !c.is_ascii_digit() {
            out.push(c);
            continue;
        }
        let mut run = String::from(c);
        while chars.peek().is_some_and(char::is_ascii_digit) {
            run.push(chars.next().expect("peeked digit is present"));
        }
        // an all-zero run keeps a single digit so the code stays well-formed.
        let trimmed = run.trim_start_matches('0');
        out.push_str(if trimmed.is_empty() { "0" } else { trimmed });
    }
    out
}

/// Matches room codes like `5128.EG.003`, `00.01.001`, or `3002@5510`, even with the
/// punctuation they were pasted with, but not times like `14.30`.
fn is_room_code(token: &str) -> bool {
    let code = token.trim_matches(|c: char| !c.is_ascii_alphanumeric());
    code.contains(['.', '@'])
        && code.parse::<f64>().is_err()
        && code.chars().filter(char::is_ascii_digit).count() >= 3
        && code
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '@'))
}

impl ParsedQuery {
    /// Meilisearch drops words from the end of a query until something matches, but never
    /// the first one. Room codes therefore go first, so the text pasted around them cannot
    /// hide them.
    pub fn meili_query(&self) -> String {
        let (room_codes, other_tokens): (Vec<_>, Vec<_>) = self
            .tokens
            .iter()
            .partition(|token| matches!(token, TextToken::Text(t) if is_room_code(t)));
        room_codes
            .into_iter()
            .chain(other_tokens)
            .map(|token| match token {
                TextToken::Text(t) => strip_room_code_leading_zeros(t),
                TextToken::SplittableText((t1, t2)) => format!("{t1} {t2} {t1}{t2}"),
            })
            .collect::<Vec<String>>()
            .join(" ")
    }

    pub fn relevant_enough_for_room_highligting(&self) -> bool {
        if self.tokens.len() == 1 {
            return true;
        }
        match self.tokens.first() {
            Some(first) => match first {
                TextToken::Text(t) => t.len() > 3,
                TextToken::SplittableText((t0, _)) => t0.len() > 3,
            },
            None => false,
        }
    }
}

impl From<&str> for ParsedQuery {
    fn from(query: &str) -> Self {
        let mut result = Self::default();
        for token in Token::lexer(query) {
            match token {
                Ok(Token::Text(s)) => {
                    result.tokens.push(TextToken::Text(s));
                }
                Ok(Token::SplittableText((s1, s2))) => {
                    result.tokens.push(TextToken::SplittableText((s1, s2)));
                }
                Err(()) => {
                    warn!("Error in query parsing");
                }
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use pretty_assertions::assert_eq;

    use super::*;

    #[test]
    fn room_code_leading_zeros() {
        // letter-prefixed room codes drop insignificant leading zeros per digit run
        assert_eq!(strip_room_code_leading_zeros("H.03"), "H.3");
        assert_eq!(strip_room_code_leading_zeros("H.0003"), "H.3");
        assert_eq!(strip_room_code_leading_zeros("H.003"), "H.3");
        assert_eq!(strip_room_code_leading_zeros("H.3"), "H.3");
        // no leading zeros -> unchanged
        assert_eq!(strip_room_code_leading_zeros("C.3202"), "C.3202");
        assert_eq!(strip_room_code_leading_zeros("N-1406"), "N-1406");
        // an all-zero run collapses to a single zero
        assert_eq!(strip_room_code_leading_zeros("H.00"), "H.0");
        // purely numeric architect names and ids keep their significant zeros
        assert_eq!(strip_room_code_leading_zeros("00.01.001"), "00.01.001");
        assert_eq!(strip_room_code_leading_zeros("5604.00.011"), "5604.00.011");
        assert_eq!(strip_room_code_leading_zeros("0092@5433"), "0092@5433");
    }

    #[test]
    fn room_code_alone_is_unchanged() {
        insta::assert_snapshot!(ParsedQuery::from("5128.EG.003").meili_query(), @"5128.EG.003");
    }

    #[test]
    fn pasted_room_code_leads() {
        insta::assert_snapshot!(ParsedQuery::from("ZQE, Raum 5128.EG.003").meili_query(), @"5128.EG.003 ZQE, Raum");
        insta::assert_snapshot!(ParsedQuery::from("Raum (5128.EG.003)").meili_query(), @"(5128.EG.003) Raum");
        insta::assert_snapshot!(ParsedQuery::from("Seminarraum 5128.EG.003 im ZQE").meili_query(), @"5128.EG.003 Seminarraum im ZQE");
    }

    #[test]
    fn arch_names_lead() {
        insta::assert_snapshot!(ParsedQuery::from("MI 00.01.001").meili_query(), @"00.01.001 MI");
        insta::assert_snapshot!(ParsedQuery::from("Raum 3002@5510").meili_query(), @"3002@5510 Raum");
        insta::assert_snapshot!(ParsedQuery::from("Raum H.003").meili_query(), @"H.3 Raum");
    }

    #[test]
    fn several_room_codes_keep_their_order() {
        insta::assert_snapshot!(ParsedQuery::from("Raum 5128.EG.003 oder 5128.EG.010").meili_query(), @"5128.EG.003 5128.EG.010 Raum oder");
    }

    #[test]
    fn floors_and_times_stay_in_place() {
        insta::assert_snapshot!(ParsedQuery::from("Augustenstraße 44; Raum 209; 2.OG").meili_query(), @"Augustenstraße 44; Raum 209; 2.OG");
        insta::assert_snapshot!(ParsedQuery::from("Audimax 14.30").meili_query(), @"Audimax 14.30");
    }

    #[test]
    fn splittable_text_is_expanded() {
        insta::assert_snapshot!(ParsedQuery::from("physik hs1").meili_query(), @"physik hs 1 hs1");
    }

    #[test]
    fn text_without_room_codes_is_unchanged() {
        insta::assert_snapshot!(ParsedQuery::from("interims I").meili_query(), @"interims I");
    }

    #[test]
    fn text_token() {
        assert_eq!(
            ParsedQuery::from("foo").tokens,
            vec![TextToken::Text("foo".to_string())]
        );
        assert_eq!(
            ParsedQuery::from("foo foo").tokens,
            vec![
                TextToken::Text("foo".to_string()),
                TextToken::Text("foo".to_string()),
            ]
        );
        assert_eq!(
            ParsedQuery::from("foo hs1").tokens,
            vec![
                TextToken::Text("foo".to_string()),
                TextToken::SplittableText(("hs".to_string(), "1".to_string())),
            ]
        );
    }
}
