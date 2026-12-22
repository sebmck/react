// Fast multi-threaded Flow type stripper + React prod error-code minifier.
// Zero external dependencies — compiles cleanly with `rustc -O main.rs -o fast-strip`.

use std::collections::HashMap;
use std::env;
use std::fs;
use std::io::{self, BufWriter, Read, Write};
use std::path::Path;
use std::thread;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TokKind {
    Ident,
    Number,
    StringLit,
    TemplateNoSub,
    TemplateHead,   // `...${
    TemplateMid,    // }...${
    TemplateTail,   // }...`
    Regex,
    Punct,
    Eof,
}

#[derive(Clone, Copy, Debug)]
struct Tok {
    kind: TokKind,
    start: usize,
    end: usize,
    newline_before: bool,
}

fn is_id_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || b == b'$' || b >= 0x80
}

fn is_id_cont(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b >= 0x80
}

fn tok_str<'a>(src: &'a [u8], t: Tok) -> &'a str {
    std::str::from_utf8(&src[t.start..t.end]).unwrap_or("")
}

fn prev_allows_regex(src: &[u8], toks: &[Tok], match_paren_ctrl: &[bool]) -> bool {
    let Some(&p) = toks.last() else { return true };
    match p.kind {
        TokKind::Number | TokKind::StringLit | TokKind::TemplateNoSub | TokKind::TemplateTail | TokKind::Regex => false,
        TokKind::Ident => {
            matches!(
                tok_str(src, p),
                "return" | "throw" | "case" | "delete" | "void" | "typeof" | "yield" | "await" | "in" | "instanceof" | "of" | "new" | "do" | "else"
            )
        }
        TokKind::Punct => {
            let s = tok_str(src, p);
            if s == ")" {
                // `if (cond) /re/`, `while (cond) /re/`, `for (...) /re/`, `with (x) /re/` allow regex after `)`
                return match_paren_ctrl.last().copied().unwrap_or(false);
            }
            !matches!(s, "]" | "++" | "--" | "|}")
        }
        TokKind::TemplateHead | TokKind::TemplateMid | TokKind::Eof => true,
    }
}

fn tokenize(src: &[u8]) -> (Vec<Tok>, Vec<(usize, usize)>) {
    let n = src.len();
    let mut i = 0;
    let mut toks: Vec<Tok> = Vec::with_capacity(n / 4);
    let mut pragma_spans: Vec<(usize, usize)> = Vec::new();
    let mut brace_stack: Vec<bool> = Vec::new(); // true if brace belongs to template ${...}
    let mut paren_ctrl_stack: Vec<bool> = Vec::new(); // true if `(` follows if/while/for/with
    let mut last_closed_paren_was_ctrl: Vec<bool> = Vec::new();
    let mut newline_before = false;

    while i < n {
        let b = src[i];
        if b == b' ' || b == b'\t' || b == b'\r' || b == 0x0c || b == 0x0b {
            i += 1;
            continue;
        }
        if b == b'\n' {
            newline_before = true;
            i += 1;
            continue;
        }
        // Line comment
        if b == b'/' && i + 1 < n && src[i + 1] == b'/' {
            let start = i;
            i += 2;
            while i < n && src[i] != b'\n' {
                i += 1;
            }
            let comment = &src[start..i];
            if let Some(pos) = find_bytes(comment, b"@flow") {
                pragma_spans.push((start + pos, start + pos + 5));
            } else if let Some(pos) = find_bytes(comment, b"@noflow") {
                pragma_spans.push((start + pos, start + pos + 7));
            }
            continue;
        }
        // Block comment
        if b == b'/' && i + 1 < n && src[i + 1] == b'*' {
            let start = i;
            i += 2;
            while i + 1 < n && !(src[i] == b'*' && src[i + 1] == b'/') {
                if src[i] == b'\n' {
                    newline_before = true;
                }
                i += 1;
            }
            if i + 1 < n {
                i += 2;
            } else {
                i = n;
            }
            let comment = &src[start..i];
            if let Some(pos) = find_bytes(comment, b"@flow") {
                pragma_spans.push((start + pos, start + pos + 5));
            } else if let Some(pos) = find_bytes(comment, b"@noflow") {
                pragma_spans.push((start + pos, start + pos + 7));
            }
            continue;
        }
        // String literal
        if b == b'\'' || b == b'"' {
            let quote = b;
            let start = i;
            i += 1;
            while i < n {
                if src[i] == b'\\' {
                    i = (i + 2).min(n);
                    continue;
                }
                if src[i] == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
            toks.push(Tok { kind: TokKind::StringLit, start, end: i, newline_before });
            newline_before = false;
            continue;
        }
        // Template literal start
        if b == b'`' {
            let start = i;
            i += 1;
            let mut is_head = false;
            while i < n {
                if src[i] == b'\\' {
                    i = (i + 2).min(n);
                    continue;
                }
                if src[i] == b'$' && i + 1 < n && src[i + 1] == b'{' {
                    i += 2;
                    is_head = true;
                    brace_stack.push(true);
                    break;
                }
                if src[i] == b'`' {
                    i += 1;
                    break;
                }
                i += 1;
            }
            toks.push(Tok {
                kind: if is_head { TokKind::TemplateHead } else { TokKind::TemplateNoSub },
                start,
                end: i,
                newline_before,
            });
            newline_before = false;
            continue;
        }
        // Closing brace of template ${...}
        if b == b'}' && brace_stack.last() == Some(&true) {
            brace_stack.pop();
            let start = i;
            i += 1;
            let mut is_mid = false;
            while i < n {
                if src[i] == b'\\' {
                    i = (i + 2).min(n);
                    continue;
                }
                if src[i] == b'$' && i + 1 < n && src[i + 1] == b'{' {
                    i += 2;
                    is_mid = true;
                    brace_stack.push(true);
                    break;
                }
                if src[i] == b'`' {
                    i += 1;
                    break;
                }
                i += 1;
            }
            toks.push(Tok {
                kind: if is_mid { TokKind::TemplateMid } else { TokKind::TemplateTail },
                start,
                end: i,
                newline_before,
            });
            newline_before = false;
            continue;
        }
        // Regex literal
        if b == b'/' && prev_allows_regex(src, &toks, &last_closed_paren_was_ctrl) {
            let start = i;
            i += 1;
            let mut in_class = false;
            while i < n {
                let c = src[i];
                if c == b'\\' {
                    i = (i + 2).min(n);
                    continue;
                }
                if c == b'[' {
                    in_class = true;
                } else if c == b']' {
                    in_class = false;
                } else if c == b'/' && !in_class {
                    i += 1;
                    while i < n && src[i].is_ascii_alphabetic() {
                        i += 1;
                    }
                    break;
                } else if c == b'\n' {
                    break;
                }
                i += 1;
            }
            toks.push(Tok { kind: TokKind::Regex, start, end: i, newline_before });
            newline_before = false;
            continue;
        }
        // Number
        if b.is_ascii_digit() || (b == b'.' && i + 1 < n && src[i + 1].is_ascii_digit()) {
            let start = i;
            if b == b'0' && i + 1 < n && matches!(src[i + 1], b'x' | b'X' | b'b' | b'B' | b'o' | b'O') {
                i += 2;
                while i < n && (src[i].is_ascii_hexdigit() || src[i] == b'_') {
                    i += 1;
                }
            } else {
                while i < n && (src[i].is_ascii_digit() || src[i] == b'_') {
                    i += 1;
                }
                if i < n && src[i] == b'.' {
                    i += 1;
                    while i < n && (src[i].is_ascii_digit() || src[i] == b'_') {
                        i += 1;
                    }
                }
                if i < n && (src[i] == b'e' || src[i] == b'E') {
                    i += 1;
                    if i < n && (src[i] == b'+' || src[i] == b'-') {
                        i += 1;
                    }
                    while i < n && (src[i].is_ascii_digit() || src[i] == b'_') {
                        i += 1;
                    }
                }
            }
            if i < n && src[i] == b'n' {
                i += 1;
            }
            toks.push(Tok { kind: TokKind::Number, start, end: i, newline_before });
            newline_before = false;
            continue;
        }
        // Identifier
        if is_id_start(b) {
            let start = i;
            i += 1;
            while i < n && is_id_cont(src[i]) {
                i += 1;
            }
            toks.push(Tok { kind: TokKind::Ident, start, end: i, newline_before });
            newline_before = false;
            continue;
        }
        // Hashbang
        if b == b'#' && i == 0 && i + 1 < n && src[i + 1] == b'!' {
            while i < n && src[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // Punctuators
        let start = i;
        let len = if i + 3 < n && &src[i..i + 4] == b">>>=" {
            4
        } else if i + 2 < n
            && matches!(
                &src[i..i + 3],
                b"..." | b"===" | b"!==" | b">>>" | b"<<=" | b">>=" | b"**=" | b"&&=" | b"||=" | b"??="
            )
        {
            3
        } else if i + 1 < n
            && matches!(
                &src[i..i + 2],
                b"=>" | b"==" | b"!=" | b"<=" | b">=" | b"++" | b"--" | b"<<" | b">>" | b"&&" | b"||"
                    | b"??" | b"?." | b"**" | b"+=" | b"-=" | b"*=" | b"/=" | b"%=" | b"&=" | b"|=" | b"^="
                    | b"{|" | b"|}"
            )
        {
            2
        } else {
            1
        };
        if len == 1 && b == b'(' {
            let is_ctrl = toks.last().map_or(false, |&p| {
                p.kind == TokKind::Ident && matches!(tok_str(src, p), "if" | "while" | "for" | "with")
            });
            paren_ctrl_stack.push(is_ctrl);
        } else if len == 1 && b == b')' {
            let was_ctrl = paren_ctrl_stack.pop().unwrap_or(false);
            last_closed_paren_was_ctrl.clear();
            last_closed_paren_was_ctrl.push(was_ctrl);
        } else if len == 1 && b == b'{' {
            brace_stack.push(false);
        } else if len == 2 && &src[i..i + 2] == b"{|" {
            brace_stack.push(false);
        } else if (len == 1 && b == b'}') || (len == 2 && &src[i..i + 2] == b"|}") {
            brace_stack.pop();
        }
        i += len;
        toks.push(Tok { kind: TokKind::Punct, start, end: i, newline_before });
        newline_before = false;
    }

    toks.push(Tok { kind: TokKind::Eof, start: n, end: n, newline_before: false });
    (toks, pragma_spans)
}

fn find_bytes(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

#[derive(Clone, Debug)]
struct Edit {
    start: usize,
    end: usize,
    replacement: String,
}

struct Stripper<'a> {
    src: &'a [u8],
    toks: Vec<Tok>,
    match_table: Vec<usize>,
    edits: Vec<Edit>,
}

impl<'a> Stripper<'a> {
    fn new(src: &'a [u8], toks: Vec<Tok>) -> Self {
        let n = toks.len();
        let mut match_table = vec![n.saturating_sub(1); n];
        let mut stack: Vec<(usize, u8)> = Vec::new();
        for i in 0..n {
            let s = tok_str(src, toks[i]);
            match s {
                "(" => stack.push((i, b')')),
                "[" => stack.push((i, b']')),
                "{" | "{|" => stack.push((i, b'}')),
                ")" => {
                    if let Some(&(open, b')')) = stack.last() {
                        stack.pop();
                        match_table[open] = i;
                        match_table[i] = open;
                    }
                }
                "]" => {
                    if let Some(&(open, b']')) = stack.last() {
                        stack.pop();
                        match_table[open] = i;
                        match_table[i] = open;
                    }
                }
                "}" | "|}" => {
                    if let Some(&(open, b'}')) = stack.last() {
                        stack.pop();
                        match_table[open] = i;
                        match_table[i] = open;
                    }
                }
                _ => {}
            }
        }
        Stripper { src, toks, match_table, edits: Vec::new() }
    }
    fn s(&self, i: usize) -> &'a str {
        if i < self.toks.len() {
            tok_str(self.src, self.toks[i])
        } else {
            ""
        }
    }

    fn kind(&self, i: usize) -> TokKind {
        if i < self.toks.len() {
            self.toks[i].kind
        } else {
            TokKind::Eof
        }
    }

    fn erase(&mut self, start: usize, end: usize) {
        if start < end {
            self.edits.push(Edit { start, end, replacement: String::new() });
        }
    }

    fn replace(&mut self, start: usize, end: usize, rep: String) {
        self.edits.push(Edit { start, end, replacement: rep });
    }

    fn erase_toks(&mut self, from_idx: usize, to_idx_excl: usize) {
        if from_idx < to_idx_excl && to_idx_excl <= self.toks.len() {
            let start = self.toks[from_idx].start;
            let end = self.toks[to_idx_excl - 1].end;
            self.erase(start, end);
        }
    }

    // O(1) matching closing delimiter lookup for (, [, {, {|
    #[inline]
    fn find_matching(&self, open_idx: usize) -> usize {
        if open_idx < self.match_table.len() {
            self.match_table[open_idx]
        } else {
            open_idx
        }
    }

    // Match angle brackets <...> for type parameters/arguments.
    // Returns Some(index after matching '>') or None if not a valid angle group.
    // Handles >> and >>> splitting implicitly by tracking depth!
    fn find_matching_angle(&self, open_idx: usize) -> Option<usize> {
        if self.s(open_idx) != "<" {
            return None;
        }
        let mut depth = 0i32;
        let mut paren = 0i32;
        let mut brace = 0i32;
        let mut bracket = 0i32;
        let mut i = open_idx;
        while i < self.toks.len() && self.kind(i) != TokKind::Eof {
            let t = self.s(i);
            match t {
                "(" => paren += 1,
                ")" => {
                    if paren == 0 { return None; }
                    paren -= 1;
                }
                "[" => bracket += 1,
                "]" => {
                    if bracket == 0 { return None; }
                    bracket -= 1;
                }
                "{" | "{|" => brace += 1,
                "}" | "|}" => {
                    if brace == 0 { return None; }
                    brace -= 1;
                }
                "<" if paren == 0 && brace == 0 && bracket == 0 => depth += 1,
                ">" if paren == 0 && brace == 0 && bracket == 0 => {
                    depth -= 1;
                    if depth == 0 {
                        return Some(i + 1);
                    }
                }
                ">>" if paren == 0 && brace == 0 && bracket == 0 => {
                    depth -= 2;
                    if depth <= 0 {
                        return Some(i + 1);
                    }
                }
                ">>>" if paren == 0 && brace == 0 && bracket == 0 => {
                    depth -= 3;
                    if depth <= 0 {
                        return Some(i + 1);
                    }
                }
                // Disallowed tokens at top level of a type arg list
                ";" | "&&" | "||" | "==" | "===" | "!=" | "!==" | "+=" | "-=" | "*=" | "/=" if paren == 0 && brace == 0 && bracket == 0 => {
                    return None;
                }
                _ => {}
            }
            i += 1;
        }
        None
    }

    // Skip a complete Flow type expression starting at `idx`. Returns index of first token after type.
    // `stop_at_eq`: stop before `=` (e.g. in `let x: Type = val` or param `a: Type = def`)
    // `stop_at_arrow`: stop before `=>` (e.g. in arrow return type `): Type =>`)
    fn skip_type(&self, mut i: usize, stop_at_eq: bool, stop_at_arrow: bool) -> usize {
        // Leading | or & (union/intersection)
        while matches!(self.s(i), "|" | "&") {
            i += 1;
        }
        i = self.skip_type_primary(i, stop_at_arrow);
        loop {
            // Postfix: [], [Key]
            while self.s(i) == "[" && !self.toks[i].newline_before {
                let close = self.find_matching(i);
                i = close + 1;
            }
            // Binary union/intersection
            if matches!(self.s(i), "|" | "&") {
                i += 1;
                i = self.skip_type_primary(i, stop_at_arrow);
                continue;
            }
            // Conditional type: T extends U ? X : Y
            if self.s(i) == "extends" && !self.toks[i].newline_before {
                i += 1;
                i = self.skip_type(i, true, false);
                if self.s(i) == "?" {
                    i += 1;
                    i = self.skip_type(i, true, false);
                    if self.s(i) == ":" {
                        i += 1;
                        i = self.skip_type(i, stop_at_eq, stop_at_arrow);
                    }
                }
                continue;
            }
            // Type predicate: `x is Type` or `implies x is Type`
            if self.s(i) == "is" && !self.toks[i].newline_before {
                i += 1;
                i = self.skip_type(i, stop_at_eq, stop_at_arrow);
                continue;
            }
            // Function type arrow inside a type (not when stop_at_arrow is true at top level)
            if self.s(i) == "=>" && !stop_at_arrow {
                i += 1;
                i = self.skip_type(i, stop_at_eq, false);
                continue;
            }
            break;
        }
        let _ = stop_at_eq;
        i
    }

    fn skip_type_primary(&self, mut i: usize, stop_at_arrow: bool) -> usize {
        // Prefix modifiers: ?, +, -, typeof, keyof, readonly, asserts, implies, ...
        while matches!(self.s(i), "?" | "+" | "-" | "typeof" | "keyof" | "readonly" | "asserts" | "implies" | "...") {
            i += 1;
        }
        match self.s(i) {
            "(" => {
                let close = self.find_matching(i);
                let after = close + 1;
                // Function type: (...) => Ret
                if self.s(after) == "=>" {
                    if !stop_at_arrow {
                        return self.skip_type(after + 1, true, false);
                    }
                    // When parsing an arrow's own return type: only consume `=> Ret` if
                    // another `=>` follows (e.g. `(x): (a: A) => void => body`).
                    let ret_end = self.skip_type(after + 1, true, true);
                    if self.s(ret_end) == "=>" {
                        return ret_end;
                    }
                }
                after
            }
            "{" | "{|" => {
                let close = self.find_matching(i);
                close + 1
            }
            "[" => {
                let close = self.find_matching(i);
                close + 1
            }
            "<" => {
                // Generic function type: <T>(...) => Ret
                if let Some(after_angle) = self.find_matching_angle(i) {
                    if self.s(after_angle) == "(" {
                        let close = self.find_matching(after_angle);
                        if self.s(close + 1) == "=>" {
                            return self.skip_type(close + 2, true, stop_at_arrow);
                        }
                        return close + 1;
                    }
                    return after_angle;
                }
                i + 1
            }
            "component" | "hook" if matches!(self.s(i + 1), "(" | "<") => {
                i += 1;
                if self.s(i) == "<" {
                    if let Some(after) = self.find_matching_angle(i) {
                        i = after;
                    }
                }
                if self.s(i) == "(" {
                    i = self.find_matching(i) + 1;
                }
                if self.s(i) == "renders" {
                    i += 1;
                    while matches!(self.s(i), "?" | "*") {
                        i += 1;
                    }
                    i = self.skip_type(i, true, stop_at_arrow);
                } else if self.s(i) == "=>" && !stop_at_arrow {
                    i = self.skip_type(i + 1, true, false);
                }
                i
            }
            "interface" => {
                i += 1;
                if self.s(i) == "extends" {
                    i += 1;
                    loop {
                        i = self.skip_qualified_type(i);
                        if self.s(i) == "," { i += 1; } else { break; }
                    }
                }
                if self.s(i) == "{" {
                    return self.find_matching(i) + 1;
                }
                i
            }
            _ => {
                match self.kind(i) {
                    TokKind::Ident => self.skip_qualified_type(i),
                    TokKind::StringLit | TokKind::Number | TokKind::TemplateNoSub => i + 1,
                    _ => i,
                }
            }
        }
    }

    fn skip_qualified_type(&self, mut i: usize) -> usize {
        if self.kind(i) == TokKind::Ident {
            i += 1;
            while self.s(i) == "." && self.kind(i + 1) == TokKind::Ident {
                i += 2;
            }
            if self.s(i) == "<" && !self.toks[i].newline_before {
                if let Some(after) = self.find_matching_angle(i) {
                    i = after;
                }
            }
        }
        i
    }

    // Strip Flow types inside a function/arrow/method parameter list `(...)`
    // Returns index of `)`
    fn strip_params(&mut self, open_paren: usize) -> usize {
        let close_paren = self.find_matching(open_paren);
        let mut i = open_paren + 1;

        // Check `this: Type` first parameter
        if i < close_paren && self.s(i) == "this" && self.s(i + 1) == ":" {
            let after_type = self.skip_type(i + 2, true, false);
            let end_idx = if after_type < close_paren && self.s(after_type) == "," {
                after_type + 1
            } else {
                after_type
            };
            self.erase_toks(i, end_idx);
            i = end_idx;
        }

        let mut depth = 0i32;
        while i < close_paren {
            let t = self.s(i);
            if matches!(t, "(" | "[" | "{" | "{|") {
                depth += 1;
                if depth == 1 && (t == "{" || t == "[") {
                    // Destructuring param `{a, b}: Type = default`
                    let match_end = self.find_matching(i);
                    // Process default values inside destructuring
                    self.strip_range(i + 1, match_end, false, false);
                    i = match_end + 1;
                    depth = 0;
                    if i < close_paren && self.s(i) == "?" {
                        self.erase_toks(i, i + 1);
                        i += 1;
                    }
                    if i < close_paren && self.s(i) == ":" {
                        let after = self.skip_type(i + 1, true, false).min(close_paren);
                        self.erase_toks(i, after);
                        i = after;
                    }
                    continue;
                }
                i += 1;
                continue;
            }
            if matches!(t, ")" | "]" | "}" | "|}") {
                depth -= 1;
                i += 1;
                continue;
            }
            if depth == 0 {
                if t == "=" {
                    // Default value expression until top-level `,` or `)`
                    let expr_start = i + 1;
                    let mut j = expr_start;
                    let mut d = 0i32;
                    while j < close_paren {
                        let jt = self.s(j);
                        if matches!(jt, "(" | "[" | "{" | "{|") { d += 1; }
                        else if matches!(jt, ")" | "]" | "}" | "|}") { d -= 1; }
                        else if d == 0 && jt == "," { break; }
                        j += 1;
                    }
                    self.strip_range(expr_start, j, false, false);
                    i = j;
                    continue;
                }
                if t == "?" {
                    // Optional parameter `foo?: Type` or `foo?,` or `foo?)`
                    let prev_ok = i > open_paren + 1 && self.kind(i - 1) == TokKind::Ident;
                    if prev_ok && matches!(self.s(i + 1), ":" | "," | ")" | "=") {
                        self.erase_toks(i, i + 1);
                        i += 1;
                        continue;
                    }
                }
                if t == ":" {
                    let after = self.skip_type(i + 1, true, false).min(close_paren);
                    self.erase_toks(i, after);
                    i = after;
                    continue;
                }
            }
            i += 1;
        }
        close_paren
    }

    // Check if `open_paren` starts an arrow function `(params): Ret =>` or `(params) =>`
    // Returns Some((close_paren, Option<ret_type_end>, arrow_idx))
    fn check_arrow(&self, open_paren: usize) -> Option<(usize, Option<usize>, usize)> {
        let close = self.find_matching(open_paren);
        if close >= self.toks.len() || self.s(close) != ")" {
            return None;
        }
        let after = close + 1;
        if self.s(after) == "=>" {
            return Some((close, None, after));
        }
        if self.s(after) == ":" {
            // Try stopping before `=>` first (handles `(x): (A | B) => x`), then allow
            // function return types (handles `(x): (a: A) => B => fn`).
            let type_end = self.skip_type(after + 1, true, true);
            if self.s(type_end) == "=>" {
                return Some((close, Some(type_end), type_end));
            }
            let fn_type_end = self.skip_type(after + 1, true, false);
            if self.s(fn_type_end) == "=>" {
                return Some((close, Some(fn_type_end), fn_type_end));
            }
        }
        None
    }

    // Check if `idx` starts a statement-level Flow declaration
    fn at_stmt_start(&self, i: usize, range_start: usize) -> bool {
        if i == range_start {
            return true;
        }
        let prev = self.s(i - 1);
        if matches!(prev, ";" | "{" | "}" | "else" | "do") {
            return true;
        }
        // After ASI newline (previous line didn't end with an operator continuing expr)
        if self.toks[i].newline_before {
            if !matches!(
                prev,
                "(" | "[" | "," | ":" | "?" | "=" | "+" | "-" | "*" | "/" | "%" | "&&" | "||" | "??"
                    | "&" | "|" | "^" | "==" | "===" | "!=" | "!==" | "<" | "<=" | ">" | ">=" | "." | "?."
                    | "=>" | "return" | "throw" | "yield" | "await" | "case" | "default" | "export" | "import"
                    | "new" | "typeof" | "void" | "delete" | "in" | "instanceof" | "of"
            ) {
                return true;
            }
        }
        false
    }

    // Strip a class body `{ ... }`
    fn strip_class_body(&mut self, open_brace: usize) -> usize {
        let close_brace = self.find_matching(open_brace);
        let mut i = open_brace + 1;
        while i < close_brace {
            if self.s(i) == ";" {
                i += 1;
                continue;
            }
            // `declare ...;` class field
            if self.s(i) == "declare" && self.s(i + 1) != "(" && self.s(i + 1) != "=" && self.s(i + 1) != ":" {
                let start = i;
                i += 1;
                // Skip until ; or newline at depth 0
                let mut d = 0i32;
                while i < close_brace {
                    let t = self.s(i);
                    if d == 0 && t == ";" {
                        i += 1;
                        break;
                    }
                    if d == 0 && self.toks[i].newline_before && !matches!(self.s(i - 1), ":" | "=" | "|" | "&" | "," | "<") {
                        break;
                    }
                    if matches!(t, "(" | "[" | "{" | "{|") { d += 1; }
                    else if matches!(t, ")" | "]" | "}" | "|}") { d -= 1; }
                    i += 1;
                }
                self.erase_toks(start, i);
                continue;
            }

            // Optional modifiers: static, async, get, set, *, +, -
            if matches!(self.s(i), "+" | "-") && self.kind(i + 1) == TokKind::Ident {
                self.erase_toks(i, i + 1);
                i += 1;
            }
            while matches!(self.s(i), "static" | "async" | "get" | "set" | "*") {
                // Only modifier if not followed by ( or = or : or ;
                if matches!(self.s(i + 1), "(" | "=" | ":" | ";" | "<") {
                    break;
                }
                i += 1;
            }
            if matches!(self.s(i), "+" | "-") && self.kind(i + 1) == TokKind::Ident {
                self.erase_toks(i, i + 1);
                i += 1;
            }

            // Property/method name (ident, string, number, or [computed])
            if self.s(i) == "[" {
                let close = self.find_matching(i);
                self.strip_range(i + 1, close, false, false);
                i = close + 1;
            } else if matches!(self.kind(i), TokKind::Ident | TokKind::StringLit | TokKind::Number) {
                i += 1;
            } else {
                i += 1;
                continue;
            }

            // Method with optional `<T>(params): Ret { body }`
            if self.s(i) == "<" {
                if let Some(after_angle) = self.find_matching_angle(i) {
                    if self.s(after_angle) == "(" {
                        self.erase_toks(i, after_angle);
                        i = after_angle;
                    }
                }
            }
            if self.s(i) == "(" {
                let close_p = self.strip_params(i);
                i = close_p + 1;
                if i < close_brace && self.s(i) == ":" {
                    let after_ret = self.skip_type(i + 1, true, true);
                    self.erase_toks(i, after_ret);
                    i = after_ret;
                }
                if i < close_brace && self.s(i) == "{" {
                    let close_m = self.find_matching(i);
                    self.strip_range(i + 1, close_m, true, false);
                    i = close_m + 1;
                }
                continue;
            }

            // Class field: `foo?: Type = expr;` or `foo: Type;`
            if i < close_brace && self.s(i) == "?" {
                self.erase_toks(i, i + 1);
                i += 1;
            }
            if i < close_brace && self.s(i) == ":" {
                let after = self.skip_type(i + 1, true, false).min(close_brace);
                self.erase_toks(i, after);
                i = after;
            }
            if i < close_brace && self.s(i) == "=" {
                let expr_start = i + 1;
                let mut j = expr_start;
                let mut d = 0i32;
                while j < close_brace {
                    let jt = self.s(j);
                    if d == 0 && jt == ";" { break; }
                    if d == 0 && self.toks[j].newline_before && !matches!(self.s(j - 1), "=" | "+" | "-" | "*" | "/" | "?" | ":" | "," | "(" | "[" | "{" | "&&" | "||" | "??" | "." | "=>") {
                        break;
                    }
                    if matches!(jt, "(" | "[" | "{" | "{|") { d += 1; }
                    else if matches!(jt, ")" | "]" | "}" | "|}") { d -= 1; }
                    j += 1;
                }
                self.strip_range(expr_start, j, false, false);
                i = j;
                if i < close_brace && self.s(i) == ";" {
                    i += 1;
                }
                continue;
            }
            if i < close_brace && self.s(i) == ";" {
                i += 1;
            }
        }
        close_brace
    }

    // Strip Flow types in a statement or expression range [start, end)
    fn strip_range(&mut self, start: usize, end: usize, allow_stmts: bool, in_obj_lit: bool) {
        let mut i = start;
        let mut ternary_depth = 0i32;
        let mut last_colon_was_ternary = false;

        while i < end {
            let t = self.s(i);
            let k = self.kind(i);
            let prev_colon_ternary = last_colon_was_ternary;
            last_colon_was_ternary = false;

            // Handle object literal methods (named or computed `[sym](): Ret {`) cleanly
            if in_obj_lit && t == "[" {
                let close_br = self.find_matching(i);
                self.strip_range(i + 1, close_br, false, false);
                let mut after_key = close_br + 1;
                if after_key < end && self.s(after_key) == "<" {
                    if let Some(after_angle) = self.find_matching_angle(after_key) {
                        if self.s(after_angle) == "(" {
                            self.erase_toks(after_key, after_angle);
                            after_key = after_angle;
                        }
                    }
                }
                if after_key < end && self.s(after_key) == "(" {
                    let close_p = self.find_matching(after_key);
                    let after_p = close_p + 1;
                    let is_method = (after_p < end && self.s(after_p) == "{")
                        || (after_p < end && self.s(after_p) == ":" && {
                            let ar = self.skip_type(after_p + 1, true, false);
                            ar < end && self.s(ar) == "{"
                        });
                    if is_method {
                        let cp = self.strip_params(after_key);
                        i = cp + 1;
                        if i < end && self.s(i) == ":" {
                            let after_ret = self.skip_type(i + 1, true, false);
                            self.erase_toks(i, after_ret);
                            i = after_ret;
                        }
                        if i < end && self.s(i) == "{" {
                            let cb = self.find_matching(i);
                            self.strip_range(i + 1, cb, true, false);
                            i = cb + 1;
                        }
                        continue;
                    }
                }
                i = close_br + 1;
                continue;
            }
            if in_obj_lit && k == TokKind::Ident && i + 1 < end {
                // Method shorthand inside object literal: `foo<T>(a: A): Ret { ... }` or `async foo(...)`
                if matches!(t, "async" | "get" | "set") && self.kind(i + 1) == TokKind::Ident && matches!(self.s(i + 2), "(" | "<") {
                    i += 1;
                    continue;
                }
                if self.s(i + 1) == "<" {
                    if let Some(after_angle) = self.find_matching_angle(i + 1) {
                        if self.s(after_angle) == "(" {
                            let close_p = self.find_matching(after_angle);
                            if self.s(close_p + 1) == "{" || (self.s(close_p + 1) == ":" && self.s(self.skip_type(close_p + 2, true, true)) == "{") {
                                self.erase_toks(i + 1, after_angle);
                                let cp = self.strip_params(after_angle);
                                i = cp + 1;
                                if i < end && self.s(i) == ":" {
                                    let after_ret = self.skip_type(i + 1, true, true);
                                    self.erase_toks(i, after_ret);
                                    i = after_ret;
                                }
                                if i < end && self.s(i) == "{" {
                                    let cb = self.find_matching(i);
                                    self.strip_range(i + 1, cb, true, false);
                                    i = cb + 1;
                                }
                                continue;
                            }
                        }
                    }
                }
                if self.s(i + 1) == "(" {
                    // Check if it's an object method: `foo(params): Ret {` or `foo(params) {`
                    let close_p = self.find_matching(i + 1);
                    let after_p = close_p + 1;
                    let is_method = if after_p < end && self.s(after_p) == "{" {
                        true
                    } else if after_p < end && self.s(after_p) == ":" {
                        let after_ret = self.skip_type(after_p + 1, true, false);
                        after_ret < end && self.s(after_ret) == "{"
                    } else {
                        false
                    };
                    if is_method {
                        let cp = self.strip_params(i + 1);
                        i = cp + 1;
                        if i < end && self.s(i) == ":" {
                            let after_ret = self.skip_type(i + 1, true, false);
                            self.erase_toks(i, after_ret);
                            i = after_ret;
                        }
                        if i < end && self.s(i) == "{" {
                            let cb = self.find_matching(i);
                            self.strip_range(i + 1, cb, true, false);
                            i = cb + 1;
                        }
                        continue;
                    }
                }
            }

            // Statement-level Flow declarations
            if allow_stmts && self.at_stmt_start(i, start) {
                // `import ...`
                if t == "import" && i + 1 < end && self.s(i + 1) != "(" && self.s(i + 1) != "." {
                    i = self.strip_import(i, end);
                    continue;
                }
                // `export ...`
                if t == "export" {
                    i = self.strip_export(i, end);
                    continue;
                }
                // `type Foo = ...;`
                if t == "type" && i + 1 < end && self.kind(i + 1) == TokKind::Ident && !self.toks[i + 1].newline_before {
                    let mut j = i + 2;
                    if j < end && self.s(j) == "<" {
                        if let Some(after) = self.find_matching_angle(j) { j = after; }
                    }
                    if j < end && self.s(j) == "=" {
                        let mut k2 = self.skip_type(j + 1, false, false).min(end);
                        if k2 < end && self.s(k2) == ";" { k2 += 1; }
                        self.erase_toks(i, k2);
                        i = k2;
                        continue;
                    }
                }
                // `opaque type Foo = ...;`
                if t == "opaque" && i + 2 < end && self.s(i + 1) == "type" && self.kind(i + 2) == TokKind::Ident {
                    let mut j = i + 3;
                    if j < end && self.s(j) == "<" {
                        if let Some(after) = self.find_matching_angle(j) { j = after; }
                    }
                    if j < end && self.s(j) == ":" {
                        j = self.skip_type(j + 1, true, true);
                    }
                    if j < end && self.s(j) == "=" {
                        let mut k2 = self.skip_type(j + 1, false, false).min(end);
                        if k2 < end && self.s(k2) == ";" { k2 += 1; }
                        self.erase_toks(i, k2);
                        i = k2;
                        continue;
                    }
                }
                // `interface Foo { ... }`
                if t == "interface" && i + 1 < end && self.kind(i + 1) == TokKind::Ident && !self.toks[i + 1].newline_before {
                    let mut j = i + 2;
                    if j < end && self.s(j) == "<" {
                        if let Some(after) = self.find_matching_angle(j) { j = after; }
                    }
                    if j < end && self.s(j) == "extends" {
                        j += 1;
                        while j < end && self.s(j) != "{" {
                            j = self.skip_qualified_type(j);
                            if self.s(j) == "," { j += 1; } else { break; }
                        }
                    }
                    if j < end && self.s(j) == "{" {
                        let close = self.find_matching(j);
                        self.erase_toks(i, (close + 1).min(end));
                        i = (close + 1).min(end);
                        continue;
                    }
                }
                // `declare ...`
                if t == "declare" && i + 1 < end && matches!(self.s(i + 1), "var" | "let" | "const" | "function" | "class" | "interface" | "type" | "opaque" | "module" | "export" | "namespace") {
                    i = self.strip_declare(i, end);
                    continue;
                }
            }

            // Variable declarations: `let` / `const` / `var`
            if matches!(t, "let" | "const" | "var") && i + 1 < end && (i == start || self.s(i - 1) != ".") {
                // Make sure not `as const`
                if t == "const" && i > start && self.s(i - 1) == "as" {
                    i += 1;
                    continue;
                }
                i = self.strip_var_decl(i, end);
                continue;
            }

            // `function` declaration or expression
            if t == "function" && (i == start || self.s(i - 1) != ".") {
                i += 1;
                if i < end && self.s(i) == "*" { i += 1; }
                if i < end && self.kind(i) == TokKind::Ident { i += 1; }
                if i < end && self.s(i) == "<" {
                    if let Some(after) = self.find_matching_angle(i) {
                        self.erase_toks(i, after);
                        i = after;
                    }
                }
                if i < end && self.s(i) == "(" {
                    let close_p = self.strip_params(i);
                    i = close_p + 1;
                    if i < end && self.s(i) == ":" {
                        let after_ret = self.skip_type(i + 1, true, false);
                        self.erase_toks(i, after_ret);
                        i = after_ret;
                    }
                }
                continue;
            }

            // `class` declaration or expression
            if t == "class" && (i == start || self.s(i - 1) != ".") {
                i += 1;
                if i < end && self.kind(i) == TokKind::Ident && self.s(i) != "extends" && self.s(i) != "implements" {
                    i += 1;
                }
                if i < end && self.s(i) == "<" {
                    if let Some(after) = self.find_matching_angle(i) {
                        self.erase_toks(i, after);
                        i = after;
                    }
                }
                if i < end && self.s(i) == "extends" {
                    i += 1;
                    // Skip heritage expression until `implements` or `{`
                    while i < end && self.s(i) != "{" && self.s(i) != "implements" {
                        if self.s(i) == "<" {
                            if let Some(after) = self.find_matching_angle(i) {
                                if matches!(self.s(after), "{" | "implements") {
                                    self.erase_toks(i, after);
                                    i = after;
                                    break;
                                }
                            }
                        }
                        i += 1;
                    }
                }
                if i < end && self.s(i) == "implements" {
                    let imp_start = i;
                    while i < end && self.s(i) != "{" {
                        i += 1;
                    }
                    self.erase_toks(imp_start, i);
                }
                if i < end && self.s(i) == "{" {
                    let close_c = self.strip_class_body(i);
                    i = close_c + 1;
                }
                continue;
            }

            // Generic arrow function `<T>(...) =>` or call type arguments `foo<T>(...)`
            if t == "<" {
                if let Some(after_angle) = self.find_matching_angle(i) {
                    if after_angle < end && self.s(after_angle) == "(" {
                        // Case 1: generic arrow function `<T>(...) =>` or `<T>(...): Ret =>`
                        if let Some((close_p, ret_end, arrow_idx)) = self.check_arrow(after_angle) {
                            // Make sure `<` is in expression start position (not `a < b && (c) =>`)
                            let is_arrow_start = i == start || matches!(
                                self.s(i - 1),
                                "=" | "(" | "[" | "," | ":" | "?" | "return" | "throw" | "=>" | "async" | "{" | ";" | "&&" | "||" | "??" | "export" | "default"
                            );
                            if is_arrow_start {
                                self.erase_toks(i, after_angle);
                                self.strip_params(after_angle);
                                if let Some(re) = ret_end {
                                    self.erase_arrow_return_type(close_p, re, arrow_idx);
                                    i = arrow_idx + 1;
                                } else {
                                    i = arrow_idx + 1;
                                }
                                continue;
                            }
                        }
                        // Case 2: Call/new instantiation `ident<T>(...)` or `)<T>(...)`
                        let prev_is_callee = i > start && (self.kind(i - 1) == TokKind::Ident || matches!(self.s(i - 1), ")" | "]"));
                        let not_kw = i > start && !matches!(self.s(i - 1), "return" | "throw" | "case" | "else" | "yield" | "await" | "in" | "of" | "typeof" | "void" | "delete" | "new" | "instanceof");
                        if prev_is_callee && not_kw {
                            // Verify it's not a comparison like `a < b(c)`:
                            // Inside `<...>` there shouldn't be operators like `+`, `-`, `*`, `/`, `%` unless inside parens/braces, and after `>` is `(`
                            if self.looks_like_type_args(i, after_angle) {
                                self.erase_toks(i, after_angle);
                                i = after_angle;
                                continue;
                            }
                        }
                    }
                }
                i += 1;
                continue;
            }

            // Parentheses: either arrow function `(params): Ret =>`, type cast `(expr: Type)`, or normal grouping `(...)`
            if t == "(" {
                // Check arrow function first (but NOT after `if`, `while`, `for`, `switch`, `with`, `catch`)
                let after_ctrl = i > start && matches!(self.s(i - 1), "if" | "while" | "for" | "switch" | "with" | "catch");
                if !after_ctrl {
                    if let Some((close_p, ret_end, arrow_idx)) = self.check_arrow(i) {
                        self.strip_params(i);
                        if let Some(re) = ret_end {
                            self.erase_arrow_return_type(close_p, re, arrow_idx);
                        }
                        i = arrow_idx + 1;
                        continue;
                    }
                }
                let close_p = self.find_matching(i);
                // `catch (err: Type)` has a Flow type annotation on the catch binding
                if i > start && self.s(i - 1) == "catch" {
                    self.strip_params(i);
                    i = close_p + 1;
                    continue;
                }
                // Check for Flow type cast `(expr: Type)` — NEVER inside a function call `foo(...)`
                // or control header `if/while/for/switch/with/catch (...)`!
                let is_call_paren = i > 0 && {
                    let ps = self.s(i - 1);
                    let pk = self.kind(i - 1);
                    matches!(ps, ")" | "]")
                        || (pk == TokKind::Ident
                            && !matches!(
                                ps,
                                "return" | "throw" | "case" | "delete" | "void" | "typeof" | "yield" | "await" | "in" | "instanceof" | "of" | "new" | "else" | "do"
                            ))
                };
                if !after_ctrl && !is_call_paren {
                    if let Some(colon_idx) = self.find_top_level_cast_colon(i + 1, close_p) {
                        self.strip_range(i + 1, colon_idx, false, false);
                        self.erase_toks(colon_idx, close_p);
                        i = close_p + 1;
                        continue;
                    }
                }
                self.strip_range(i + 1, close_p, false, false);
                i = close_p + 1;
                continue;
            }

            // Braces `{ ... }`: distinguish block vs object literal
            if t == "{" {
                let close_b = self.find_matching(i);
                let is_obj = self.is_object_literal_brace(i, allow_stmts, in_obj_lit, prev_colon_ternary);
                self.strip_range(i + 1, close_b, !is_obj, is_obj);
                i = close_b + 1;
                continue;
            }

            // Brackets `[ ... ]`
            if t == "[" {
                let close_br = self.find_matching(i);
                self.strip_range(i + 1, close_br, false, false);
                i = close_br + 1;
                continue;
            }

            // `as Type` / `as const` expression
            if t == "as" && !self.toks[i].newline_before && i > start && i + 1 < end {
                let prev = self.toks[i - 1];
                let prev_s = self.s(i - 1);
                let prev_is_prop = i >= 2 && matches!(self.s(i - 2), "." | "?.");
                let prev_is_expr = prev_is_prop
                    || (matches!(
                        prev.kind,
                        TokKind::Ident | TokKind::Number | TokKind::StringLit | TokKind::TemplateNoSub | TokKind::TemplateTail | TokKind::Regex
                    ) && !matches!(
                        prev_s,
                        "import" | "export" | "return" | "throw" | "case" | "let" | "const" | "var" | "function" | "class" | "new" | "typeof" | "void" | "delete" | "in" | "of" | "else" | "do"
                    ))
                    || matches!(prev_s, ")" | "]" | "}");
                let next_s = self.s(i + 1);
                // Don't treat object key `{ as: 1 }` or assignment `as = 1` or call `as()` or member `x.as` as Flow `as`!
                let not_prop_or_var = prev_s != "." && prev_s != "?." && !matches!(next_s, ":" | "=" | "," | ";" | ")" | "]" | "}");
                if prev_is_expr && not_prop_or_var {
                    let as_start = i;
                    while i < end && self.s(i) == "as" && !self.toks[i].newline_before {
                        let ns = self.s(i + 1);
                        if ns == "const" {
                            i += 2;
                        } else {
                            let after_type = self.skip_type(i + 1, true, false).min(end);
                            if after_type > i + 1 {
                                i = after_type;
                            } else {
                                break;
                            }
                        }
                    }
                    if i > as_start {
                        self.erase_toks(as_start, i);
                        continue;
                    }
                }
            }

            // Track ternary `?` / `:`
            if t == "?" {
                ternary_depth += 1;
            } else if t == ":" && ternary_depth > 0 {
                ternary_depth -= 1;
                last_colon_was_ternary = true;
            }

            i += 1;
        }
    }

    fn erase_arrow_return_type(&mut self, close_p: usize, ret_end: usize, arrow_idx: usize) {
        // Check if there is a newline between `)` and `=>`
        let has_nl = self.src[self.toks[close_p].end..self.toks[arrow_idx].start].contains(&b'\n');
        if has_nl {
            // Move `=>` right after `)` and erase original `=>`, preserving line count
            self.replace(self.toks[close_p].end, self.toks[close_p].end, " =>".to_string());
            self.erase_toks(close_p + 1, arrow_idx + 1);
        } else {
            self.erase_toks(close_p + 1, ret_end);
        }
    }

    fn is_object_literal_brace(&self, i: usize, allow_stmts: bool, in_obj_lit: bool, prev_colon_ternary: bool) -> bool {
        if i == 0 {
            return false;
        }
        let prev = self.s(i - 1);
        if prev == ":" {
            // In statement position (`case x: {`, `default: {`, `label: {`), `{` is a block;
            // inside expressions, object literals, or ternary else-branches (`cond ? a : { ... }`), it's an object literal!
            return !allow_stmts || in_obj_lit || prev_colon_ternary;
        }
        if prev == "default" {
            return i >= 2 && self.s(i - 2) == "export";
        }
        matches!(
            prev,
            "=" | "(" | "[" | "," | "?" | "return" | "throw" | "yield" | "await" | "&&" | "||" | "??" | "+" | "-" | "!" | "~" | "==" | "===" | "!=" | "!==" | "..."
        )
    }

    fn looks_like_type_args(&self, open_angle: usize, after_angle: usize) -> bool {
        // Check tokens inside <...> at depth 1: reject obvious arithmetic/value-only tokens
        let mut i = open_angle + 1;
        let end = after_angle - 1;
        if i >= end {
            return false;
        }
        let mut depth = 0i32;
        while i < end {
            let t = self.s(i);
            if matches!(t, "(" | "[" | "{" | "{|" | "<") { depth += 1; }
            else if matches!(t, ")" | "]" | "}" | "|}" | ">") { depth -= 1; }
            else if depth == 0 && matches!(t, "*" | "/" | "%" | "<<" | ">>" | ">>>" | "++" | "--" | "!" | "~" | "^" | "instanceof" | "in" | "new" | "delete" | "await" | "yield") {
                return false;
            }
            i += 1;
        }
        true
    }

    fn find_top_level_cast_colon(&self, start: usize, end: usize) -> Option<usize> {
        let mut i = start;
        let mut depth = 0i32;
        let mut ternary = 0i32;
        while i < end {
            let t = self.s(i);
            // If there's a top-level `,` or `=>` or `function` before `:`, this isn't a Flow cast `(expr: Type)`.
            if depth == 0 && matches!(t, "," | "=>") {
                return None;
            }
            match t {
                "(" | "[" | "{" | "{|" => depth += 1,
                ")" | "]" | "}" | "|}" => depth -= 1,
                "?" if depth == 0 => ternary += 1,
                ":" if depth == 0 => {
                    if ternary > 0 {
                        ternary -= 1;
                    } else {
                        // A `:` followed by `=>` or `{` inside parens is an arrow/function return type, not a cast!
                        let after = self.skip_type(i + 1, true, true);
                        if after < end && matches!(self.s(after), "=>" | "{") {
                            return None;
                        }
                        return Some(i);
                    }
                }
                _ => {}
            }
            i += 1;
        }
        None
    }

    fn strip_import(&mut self, i: usize, end: usize) -> usize {
        // `import type ...;` or `import typeof ...;`
        if i + 1 < end && matches!(self.s(i + 1), "type" | "typeof") {
            let next2 = self.s(i + 2);
            // Beware `import type from 'foo'` (default import named `type`) vs `import type Foo from` / `import type {` / `import type *`
            if next2 != "from" && next2 != "," {
                let mut j = i + 2;
                while j < end {
                    if self.s(j) == ";" {
                        j += 1;
                        break;
                    }
                    if self.s(j) == "from" && j + 1 < end && self.kind(j + 1) == TokKind::StringLit {
                        j += 2;
                        if j < end && self.s(j) == ";" { j += 1; }
                        break;
                    }
                    j += 1;
                }
                self.erase_toks(i, j);
                return j;
            }
        }

        // `import { type A, typeof B, C } from '...'`
        let mut j = i + 1;
        while j < end && self.s(j) != "{" && self.s(j) != ";" && self.s(j) != "from" {
            j += 1;
        }
        if j < end && self.s(j) == "{" {
            let close_b = self.find_matching(j);
            let mut k = j + 1;
            while k < close_b {
                if matches!(self.s(k), "type" | "typeof")
                    && k + 1 < close_b
                    && self.kind(k + 1) == TokKind::Ident
                    && self.s(k + 1) != "as"
                    && self.s(k + 1) != ","
                {
                    let spec_start = k;
                    k += 2;
                    if k < close_b && self.s(k) == "as" && k + 1 < close_b {
                        k += 2;
                    }
                    if k < close_b && self.s(k) == "," {
                        k += 1;
                    }
                    self.erase_toks(spec_start, k);
                    continue;
                }
                k += 1;
            }
            j = close_b + 1;
        }
        while j < end {
            if self.s(j) == ";" { return j + 1; }
            if self.s(j) == "from" && j + 1 < end && self.kind(j + 1) == TokKind::StringLit {
                j += 2;
                if j < end && self.s(j) == ";" { j += 1; }
                return j;
            }
            j += 1;
        }
        j
    }

    fn strip_export(&mut self, i: usize, end: usize) -> usize {
        if i + 1 >= end { return i + 1; }
        let next = self.s(i + 1);
        // `export type ...` / `export typeof ...`
        if matches!(next, "type" | "typeof") && i + 2 < end {
            let n2 = self.s(i + 2);
            if n2 == "{" || n2 == "*" {
                let mut j = i + 2;
                if n2 == "{" {
                    j = self.find_matching(j) + 1;
                } else {
                    j += 1;
                }
                if j < end && self.s(j) == "from" && j + 1 < end {
                    j += 2;
                }
                if j < end && self.s(j) == ";" { j += 1; }
                self.erase_toks(i, j);
                return j;
            } else if self.kind(i + 2) == TokKind::Ident {
                let mut j = i + 3;
                if j < end && self.s(j) == "<" {
                    if let Some(after) = self.find_matching_angle(j) { j = after; }
                }
                if j < end && self.s(j) == "=" {
                    let mut k2 = self.skip_type(j + 1, false, false).min(end);
                    if k2 < end && self.s(k2) == ";" { k2 += 1; }
                    self.erase_toks(i, k2);
                    return k2;
                }
            }
        }
        // `export opaque type ...`
        if next == "opaque" && i + 2 < end && self.s(i + 2) == "type" {
            let mut j = i + 4;
            if j < end && self.s(j) == "<" {
                if let Some(after) = self.find_matching_angle(j) { j = after; }
            }
            if j < end && self.s(j) == ":" {
                j = self.skip_type(j + 1, true, true);
            }
            if j < end && self.s(j) == "=" {
                let mut k2 = self.skip_type(j + 1, false, false).min(end);
                if k2 < end && self.s(k2) == ";" { k2 += 1; }
                self.erase_toks(i, k2);
                return k2;
            }
        }
        // `export interface ...`
        if next == "interface" && i + 2 < end && self.kind(i + 2) == TokKind::Ident {
            let mut j = i + 3;
            if j < end && self.s(j) == "<" {
                if let Some(after) = self.find_matching_angle(j) { j = after; }
            }
            if j < end && self.s(j) == "extends" {
                j += 1;
                while j < end && self.s(j) != "{" {
                    j = self.skip_qualified_type(j);
                    if self.s(j) == "," { j += 1; } else { break; }
                }
            }
            if j < end && self.s(j) == "{" {
                let close = self.find_matching(j);
                self.erase_toks(i, (close + 1).min(end));
                return (close + 1).min(end);
            }
        }
        // `export { type A, B }`
        if next == "{" {
            let close_b = self.find_matching(i + 1);
            let mut k = i + 2;
            while k < close_b {
                if matches!(self.s(k), "type" | "typeof")
                    && k + 1 < close_b
                    && self.kind(k + 1) == TokKind::Ident
                    && self.s(k + 1) != "as"
                    && self.s(k + 1) != ","
                {
                    let spec_start = k;
                    k += 2;
                    if k < close_b && self.s(k) == "as" && k + 1 < close_b {
                        k += 2;
                    }
                    if k < close_b && self.s(k) == "," {
                        k += 1;
                    }
                    self.erase_toks(spec_start, k);
                    continue;
                }
                k += 1;
            }
            return close_b + 1;
        }
        i + 1
    }

    fn strip_declare(&mut self, i: usize, end: usize) -> usize {
        let mut j = i + 1;
        if j < end && self.s(j) == "export" {
            j += 1;
            if j < end && self.s(j) == "default" { j += 1; }
        }
        if j < end && matches!(self.s(j), "class" | "interface" | "module" | "namespace") {
            while j < end && self.s(j) != "{" && self.s(j) != ";" {
                j += 1;
            }
            if j < end && self.s(j) == "{" {
                j = self.find_matching(j) + 1;
            } else if j < end && self.s(j) == ";" {
                j += 1;
            }
            self.erase_toks(i, j.min(end));
            return j.min(end);
        }
        // declare var / let / const / function / type / opaque type
        let mut d = 0i32;
        while j < end {
            let t = self.s(j);
            if d == 0 && t == ";" {
                j += 1;
                break;
            }
            if matches!(t, "(" | "[" | "{" | "{|") { d += 1; }
            else if matches!(t, ")" | "]" | "}" | "|}") { d -= 1; }
            j += 1;
        }
        self.erase_toks(i, j.min(end));
        j.min(end)
    }

    fn strip_var_decl(&mut self, start: usize, end: usize) -> usize {
        let mut i = start + 1;
        loop {
            if i >= end { break; }
            // Binding pattern: identifier, `{...}`, or `[...]`
            if self.kind(i) == TokKind::Ident {
                i += 1;
            } else if matches!(self.s(i), "{" | "[") {
                let close = self.find_matching(i);
                self.strip_range(i + 1, close, false, false);
                i = close + 1;
            } else {
                break;
            }
            // Optional `: Type`
            if i < end && self.s(i) == ":" {
                let after = self.skip_type(i + 1, true, false).min(end);
                self.erase_toks(i, after);
                i = after;
            }
            // Optional `= initializer`
            if i < end && self.s(i) == "=" {
                let expr_start = i + 1;
                let mut j = expr_start;
                let mut d = 0i32;
                while j < end {
                    let jt = self.s(j);
                    if d == 0 && (jt == "," || jt == ";") { break; }
                    if d == 0 && jt == "as" && !self.toks[j].newline_before {
                        j = self.skip_type(j + 1, true, false).min(end);
                        continue;
                    }
                    if d == 0 && jt == "<" {
                        if let Some(after_angle) = self.find_matching_angle(j) {
                            if after_angle <= end && self.s(after_angle) == "(" {
                                j = after_angle;
                                continue;
                            }
                        }
                    }
                    if d == 0 && self.toks[j].newline_before {
                        let prev = self.s(j - 1);
                        if !matches!(prev, "=" | "+" | "-" | "*" | "/" | "%" | "?" | ":" | "(" | "[" | "{" | "&&" | "||" | "??" | "." | "?." | "=>" | "!" | "~" | "|" | "&" | "^" | "==" | "===" | "!=" | "!==" | "<" | "<=" | ">" | ">=" | "new" | "typeof" | "void" | "await" | "yield") && !matches!(jt, "." | "?." | "?" | ":" | "&&" | "||" | "??" | "+" | "-" | "*" | "/" | "%" | "==" | "===" | "!=" | "!==" | "<" | "<=" | ">" | ">=" | "|" | "&" | "^" | "in" | "instanceof") {
                            break;
                        }
                    }
                    if matches!(jt, "(" | "[" | "{" | "{|") { d += 1; }
                    else if matches!(jt, ")" | "]" | "}" | "|}") {
                        if d == 0 { break; }
                        d -= 1;
                    }
                    j += 1;
                }
                self.strip_range(expr_start, j, false, false);
                i = j;
            }
            if i < end && self.s(i) == "," {
                i += 1;
                continue;
            }
            break;
        }
        i
    }

    fn apply(mut self) -> String {
        self.edits.sort_by_key(|e| (e.start, e.end));
        let mut out = Vec::with_capacity(self.src.len());
        let mut pos = 0usize;
        let src = self.src;
        for e in self.edits {
            if e.start < pos {
                continue;
            }
            out.extend_from_slice(&src[pos..e.start]);
            if !e.replacement.is_empty() {
                out.extend_from_slice(e.replacement.as_bytes());
            } else {
                // Preserve newlines to keep ASI & line numbers intact!
                for &b in &src[e.start..e.end] {
                    if b == b'\n' {
                        out.push(b'\n');
                    } else {
                        out.push(b' ');
                    }
                }
            }
            pos = e.end;
        }
        out.extend_from_slice(&src[pos..]);
        String::from_utf8(out).unwrap_or_else(|_| String::from_utf8_lossy(src).into_owned())
    }
}

fn strip_flow(source: &str) -> String {
    if !source.contains("@flow") && !source.contains("@noflow") {
        return source.to_string();
    }
    let bytes = source.as_bytes();
    let (toks, pragma_spans) = tokenize(bytes);
    let len = toks.len();
    let mut stripper = Stripper::new(bytes, toks);
    for (s, e) in pragma_spans {
        stripper.erase(s, e);
    }
    stripper.strip_range(0, len.saturating_sub(1), true, false);
    stripper.apply()
}

// Parse simple JS string literal or template literal concatenation for React error codes!
fn unescape_js_string(raw: &str) -> String {
    if raw.len() < 2 {
        return String::new();
    }
    let inner = &raw[1..raw.len() - 1];
    let mut out = String::with_capacity(inner.len());
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('r') => out.push('\r'),
                Some('t') => out.push('\t'),
                Some('b') => out.push('\x08'),
                Some('f') => out.push('\x0c'),
                Some('v') => out.push('\x0b'),
                Some('0') => out.push('\0'),
                Some('\\') => out.push('\\'),
                Some('\'') => out.push('\''),
                Some('"') => out.push('"'),
                Some('`') => out.push('`'),
                Some('x') => {
                    let h: String = chars.by_ref().take(2).collect();
                    if let Ok(v) = u32::from_str_radix(&h, 16) {
                        if let Some(ch) = char::from_u32(v) {
                            out.push(ch);
                        }
                    }
                }
                Some('u') => {
                    let next_chars: String = chars.by_ref().take(4).collect();
                    if let Ok(v) = u32::from_str_radix(&next_chars, 16) {
                        if let Some(ch) = char::from_u32(v) {
                            out.push(ch);
                        }
                    }
                }
                Some('\n') => {}
                Some('\r') => {
                    if chars.clone().next() == Some('\n') {
                        chars.next();
                    }
                }
                Some(other) => {
                    // JS drops the backslash for non-special escapes like `\/` or `\$`
                    out.push(other);
                }
                None => break,
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn eval_error_arg(src: &[u8], toks: &[Tok], start: usize, end: usize) -> Option<(String, Vec<String>)> {
    let mut msg = String::new();
    let mut exprs: Vec<String> = Vec::new();
    let mut i = start;
    while i < end {
        let t = toks[i];
        match t.kind {
            TokKind::StringLit => {
                msg.push_str(&unescape_js_string(tok_str(src, t)));
                i += 1;
            }
            TokKind::TemplateNoSub => {
                msg.push_str(&unescape_js_string(tok_str(src, t)));
                i += 1;
            }
            TokKind::TemplateHead => {
                let raw = tok_str(src, t);
                if raw.len() < 3 {
                    return None;
                }
                let cooked = format!("`{}`", &raw[1..raw.len() - 2]);
                msg.push_str(&unescape_js_string(&cooked));
                i += 1;
                loop {
                    // Read expression until matching-depth TemplateMid or TemplateTail
                    let expr_start_tok = i;
                    let mut depth = 0i32;
                    let mut tpl_depth = 0i32;
                    while i < end {
                        let tk = toks[i].kind;
                        if depth == 0 && tpl_depth == 0 && matches!(tk, TokKind::TemplateMid | TokKind::TemplateTail) {
                            break;
                        }
                        if tk == TokKind::TemplateHead {
                            tpl_depth += 1;
                        } else if tk == TokKind::TemplateTail && tpl_depth > 0 {
                            tpl_depth -= 1;
                        } else {
                            match tok_str(src, toks[i]) {
                                "(" | "[" | "{" => depth += 1,
                                ")" | "]" | "}" => depth -= 1,
                                _ => {}
                            }
                        }
                        i += 1;
                    }
                    if i >= end || i == expr_start_tok {
                        return None;
                    }
                    let expr_str = std::str::from_utf8(&src[toks[expr_start_tok].start..toks[i - 1].end]).ok()?.trim().to_string();
                    msg.push_str("%s");
                    exprs.push(expr_str);
                    let tail_tok = toks[i];
                    let raw_t = tok_str(src, tail_tok);
                    if tail_tok.kind == TokKind::TemplateMid {
                        if raw_t.len() < 3 {
                            return None;
                        }
                        let cooked_m = format!("`{}`", &raw_t[1..raw_t.len() - 2]);
                        msg.push_str(&unescape_js_string(&cooked_m));
                        i += 1;
                    } else {
                        if raw_t.len() < 2 {
                            return None;
                        }
                        let cooked_t = format!("`{}`", &raw_t[1..raw_t.len() - 1]);
                        msg.push_str(&unescape_js_string(&cooked_t));
                        i += 1;
                        break;
                    }
                }
            }
            _ => {
                // Non-literal expression operand in `+` concatenation
                let expr_start = i;
                let mut depth = 0i32;
                while i < end {
                    let s = tok_str(src, toks[i]);
                    if depth == 0 && s == "+" {
                        break;
                    }
                    // Bail on lower-precedence operators at top level (e.g. `cond ? a : b`)
                    if depth == 0 && matches!(s, "?" | ":" | "&&" | "||" | "??" | "=") {
                        return None;
                    }
                    match s {
                        "(" | "[" | "{" => depth += 1,
                        ")" | "]" | "}" => depth -= 1,
                        _ => {}
                    }
                    i += 1;
                }
                if i == expr_start {
                    return None;
                }
                let expr_str = std::str::from_utf8(&src[toks[expr_start].start..toks[i - 1].end]).ok()?.trim().to_string();
                msg.push_str("%s");
                exprs.push(expr_str);
            }
        }
        if i < end {
            if tok_str(src, toks[i]) == "+" {
                i += 1;
            } else {
                return None;
            }
        }
    }
    Some((msg, exprs))
}

fn minify_error_codes(source: &str, error_map: &HashMap<String, u32>) -> String {
    if !source.contains("Error(") {
        return source.to_string();
    }
    let bytes = source.as_bytes();
    let (toks, _) = tokenize(bytes);
    let n = toks.len().saturating_sub(1);
    let mut edits: Vec<Edit> = Vec::new();
    let mut i = 0;
    let mut needs_import = false;

    while i < n {
        let is_new_err = tok_str(bytes, toks[i]) == "new"
            && i + 2 < n
            && tok_str(bytes, toks[i + 1]) == "Error"
            && tok_str(bytes, toks[i + 2]) == "(";
        let is_call_err = tok_str(bytes, toks[i]) == "Error"
            && i + 1 < n
            && tok_str(bytes, toks[i + 1]) == "("
            && (i == 0 || !matches!(tok_str(bytes, toks[i - 1]), "." | "?." | "function" | "new"));

        if is_new_err || is_call_err {
            let call_start_idx = i;
            let open_p = if is_new_err { i + 2 } else { i + 1 };
            // Find matching `)` and first top-level `,`
            let mut j = open_p + 1;
            let mut depth = 0i32;
            let mut first_comma = None;
            while j < n {
                let s = tok_str(bytes, toks[j]);
                if depth == 0 && s == ")" {
                    break;
                }
                if depth == 0 && s == "," && first_comma.is_none() {
                    first_comma = Some(j);
                }
                match s {
                    "(" | "[" | "{" => depth += 1,
                    ")" | "]" | "}" => depth -= 1,
                    _ => {}
                }
                j += 1;
            }
            let close_p = j;
            let arg0_end = first_comma.unwrap_or(close_p);
            if arg0_end > open_p + 1 {
                if let Some((msg, exprs)) = eval_error_arg(bytes, &toks, open_p + 1, arg0_end) {
                    if msg != "react-stack-top-frame" {
                        if let Some(&code) = error_map.get(&msg) {
                            needs_import = true;
                            let mut args = vec![code.to_string()];
                            args.extend(exprs);
                            let rest_args = if let Some(fc) = first_comma {
                                std::str::from_utf8(&bytes[toks[fc].start..toks[close_p].start]).unwrap_or("")
                            } else {
                                ""
                            };
                            let rep = format!("Error(__formatProdErrorMessage({}){})", args.join(", "), rest_args);
                            edits.push(Edit {
                                start: toks[call_start_idx].start,
                                end: toks[close_p].end,
                                replacement: rep,
                            });
                            i = close_p + 1;
                            continue;
                        }
                    }
                }
            }
        }
        i += 1;
    }

    if !needs_import {
        return source.to_string();
    }

    let mut out = String::with_capacity(source.len() + 80);
    out.push_str("import __formatProdErrorMessage from 'shared/formatProdErrorMessage';\n");
    let mut pos = 0;
    for e in edits {
        out.push_str(&source[pos..e.start]);
        out.push_str(&e.replacement);
        pos = e.end;
    }
    out.push_str(&source[pos..]);
    out
}

fn parse_codes_json(text: &str) -> HashMap<String, u32> {
    let mut map = HashMap::new();
    let mut chars = text.char_indices().peekable();

    fn read_json_string(text: &str, chars: &mut std::iter::Peekable<std::str::CharIndices>) -> Option<String> {
        let (start, ch) = chars.next()?;
        if ch != '"' {
            return None;
        }
        while let Some((idx, c)) = chars.next() {
            if c == '\\' {
                chars.next();
                continue;
            }
            if c == '"' {
                return Some(text[start..idx + 1].to_string());
            }
        }
        None
    }

    while let Some(&(_, c)) = chars.peek() {
        if c == '"' {
            let Some(raw_key) = read_json_string(text, &mut chars) else { break };
            let key = &raw_key[1..raw_key.len().saturating_sub(1)];
            while let Some(&(_, wc)) = chars.peek() {
                if wc.is_ascii_whitespace() { chars.next(); } else { break; }
            }
            if let Some(&(_, ':')) = chars.peek() {
                chars.next();
                while let Some(&(_, wc)) = chars.peek() {
                    if wc.is_ascii_whitespace() { chars.next(); } else { break; }
                }
                if let Some(&(_, '"')) = chars.peek() {
                    if let Some(raw_val) = read_json_string(text, &mut chars) {
                        if let Ok(code) = key.parse::<u32>() {
                            let val = unescape_js_string(&raw_val);
                            // Match scripts/error-codes/invertObject.js last-wins semantics!
                            map.insert(val, code);
                        }
                    }
                }
            }
            continue;
        }
        chars.next();
    }
    map
}

fn strip_use_strict(source: &str) -> String {
    source
        .replace("'use strict';", "")
        .replace("\"use strict\";", "")
        .replace("'use strict'", "")
        .replace("\"use strict\"", "")
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let mut codes_path: Option<String> = None;
    let mut do_strip_strict = false;
    let mut incremental = false;
    let mut single_file: Option<String> = None;
    let mut stdout_bundle = false;
    let mut walk_dirs: Vec<String> = Vec::new();

    let mut idx = 1;
    while idx < args.len() {
        match args[idx].as_str() {
            "--codes" => {
                idx += 1;
                codes_path = args.get(idx).cloned();
            }
            "--strip-use-strict" => {
                do_strip_strict = true;
            }
            "--incremental" => {
                incremental = true;
            }
            "--stdout-bundle" => {
                stdout_bundle = true;
            }
            "--walk" => {
                idx += 1;
                if let Some(d) = args.get(idx) {
                    walk_dirs.push(d.clone());
                }
            }
            "--single" => {
                idx += 1;
                single_file = args.get(idx).cloned();
            }
            _ => {}
        }
        idx += 1;
    }

    let codes_mtime = codes_path.as_ref().and_then(|p| fs::metadata(p).ok()?.modified().ok());
    let bin_mtime = env::current_exe().ok().and_then(|p| fs::metadata(p).ok()?.modified().ok());

    if let Some(file) = single_file {
        let error_map: Option<HashMap<String, u32>> = codes_path.map(|p| {
            let text = fs::read_to_string(&p).expect("read codes.json");
            parse_codes_json(&text)
        });
        let raw = fs::read_to_string(&file).expect("read file");
        let mut code = strip_flow(&raw);
        if do_strip_strict {
            code = strip_use_strict(&code);
        }
        if let Some(ref map) = error_map {
            code = minify_error_codes(&code, map);
        }
        print!("{}", code);
        return;
    }

    // In-memory streaming mode: read source paths from --walk dirs or stdin, strip all
    // files in parallel across CPU cores, and write length-prefixed binary frames to
    // stdout: [u32 path_len, path, u32 plain_len, plain, u32 err_len, err].
    // Zero temp files, zero disk writes, zero cleanup.
    if stdout_bundle {
        let mut files: Vec<String> = Vec::new();
        if !walk_dirs.is_empty() {
            fn walk_js(dir: &Path, out: &mut Vec<String>) {
                let Ok(entries) = fs::read_dir(dir) else { return };
                for entry in entries.flatten() {
                    let name = entry.file_name();
                    let name_str = name.to_string_lossy();
                    if matches!(
                        name_str.as_ref(),
                        "__tests__" | "npm" | "node_modules" | ".git"
                    ) {
                        continue;
                    }
                    let path = entry.path();
                    if let Ok(ft) = entry.file_type() {
                        if ft.is_dir() {
                            walk_js(&path, out);
                        } else if name_str.ends_with(".js") {
                            if let Some(s) = path.to_str() {
                                out.push(s.to_string());
                            }
                        }
                    }
                }
            }
            for d in &walk_dirs {
                walk_js(Path::new(d), &mut files);
            }
        } else {
            let mut input = String::new();
            io::stdin().read_to_string(&mut input).expect("read stdin");
            for l in input.lines() {
                if !l.trim().is_empty() {
                    files.push(l.to_string());
                }
            }
        }
        if files.is_empty() {
            return;
        }
        let error_map: Option<HashMap<String, u32>> = codes_path.map(|p| {
            let text = fs::read_to_string(&p).expect("read codes.json");
            parse_codes_json(&text)
        });
        let nthreads = thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .min(files.len().max(1));
        let chunk_size = (files.len() + nthreads - 1) / nthreads;
        let mut chunks_out: Vec<Vec<(String, String, Option<String>)>> = Vec::with_capacity(nthreads);
        thread::scope(|s| {
            let mut handles = Vec::with_capacity(nthreads);
            for chunk in files.chunks(chunk_size.max(1)) {
                let err_map_ref = &error_map;
                handles.push(s.spawn(move || {
                    let mut out = Vec::with_capacity(chunk.len());
                    for src_path in chunk {
                        let raw = fs::read_to_string(src_path)
                            .unwrap_or_else(|e| panic!("read {}: {}", src_path, e));
                        let mut plain = strip_flow(&raw);
                        if do_strip_strict {
                            plain = strip_use_strict(&plain);
                        }
                        let minified = err_map_ref.as_ref().and_then(|map| {
                            if !plain.contains("Error(") {
                                return None;
                            }
                            let m = minify_error_codes(&plain, map);
                            if m == plain { None } else { Some(m) }
                        });
                        out.push((src_path.clone(), plain, minified));
                    }
                    out
                }));
            }
            for h in handles {
                chunks_out.push(h.join().expect("worker thread panicked"));
            }
        });
        let stdout = io::stdout();
        let mut w = BufWriter::with_capacity(1 << 20, stdout.lock());
        for group in chunks_out {
            for (path_str, plain, minified) in group {
                let pb = path_str.as_bytes();
                let pl = plain.as_bytes();
                w.write_all(&(pb.len() as u32).to_le_bytes()).expect("write");
                w.write_all(pb).expect("write");
                w.write_all(&(pl.len() as u32).to_le_bytes()).expect("write");
                w.write_all(pl).expect("write");
                if let Some(ref m) = minified {
                    let mb = m.as_bytes();
                    w.write_all(&(mb.len() as u32).to_le_bytes()).expect("write");
                    w.write_all(mb).expect("write");
                } else {
                    w.write_all(&0u32.to_le_bytes()).expect("write");
                }
            }
        }
        w.flush().expect("flush");
        return;
    }

    // Batch mode: read `src_path\tdst_plain[\tdst_err]` lines from stdin.
    // - If 2 fields: writes to `dst_plain` (applying `--codes` if provided).
    // - If 3 fields and 3rd is `N`: writes plain stripped code to `dst_plain` (no error minification).
    // - If 3 fields and 3rd is a path: writes plain stripped code to `dst_plain` AND
    //   error-minified code to `dst_err` in a single read + Flow-strip pass!
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).expect("read stdin");
    let jobs: Vec<(String, String, Option<String>, bool)> = input
        .lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| {
            let mut parts = l.split('\t');
            let src = parts.next()?.to_string();
            let dst = parts.next()?.to_string();
            match parts.next() {
                Some("N") => Some((src, dst, None, true)),
                Some(dst_err) if !dst_err.is_empty() => Some((src, dst, Some(dst_err.to_string()), false)),
                _ => Some((src, dst, None, false)),
            }
        })
        .collect();

    let is_stale = |src_path: &str, dst_path: &str| -> bool {
        let Ok(sm) = fs::metadata(src_path).and_then(|m| m.modified()) else { return true };
        let Ok(dm) = fs::metadata(dst_path).and_then(|m| m.modified()) else { return true };
        if dm < sm { return true; }
        if let Some(cm) = codes_mtime { if dm < cm { return true; } }
        if let Some(bm) = bin_mtime { if dm < bm { return true; } }
        false
    };

    let jobs: Vec<(String, String, Option<String>, bool)> = if incremental {
        jobs.into_iter()
            .filter(|(src, dst, dst_err, _)| {
                is_stale(src, dst) || dst_err.as_deref().map_or(false, |de| is_stale(src, de))
            })
            .collect()
    } else {
        jobs
    };

    if jobs.is_empty() {
        return;
    }

    // Load codes.json lazily ONLY if there are actually files to process!
    let error_map: Option<HashMap<String, u32>> = codes_path.map(|p| {
        let text = fs::read_to_string(&p).expect("read codes.json");
        parse_codes_json(&text)
    });

    // Pre-create unique parent directories once on main thread (avoids contending APFS syscalls)
    let mut parents: std::collections::HashSet<&Path> = std::collections::HashSet::new();
    for (_, dst_path, dst_err, _) in &jobs {
        if let Some(p) = Path::new(dst_path).parent() {
            parents.insert(p);
        }
        if let Some(de) = dst_err {
            if let Some(p) = Path::new(de).parent() {
                parents.insert(p);
            }
        }
    }
    for p in parents {
        let _ = fs::create_dir_all(p);
    }

    let nthreads = thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(jobs.len().max(1));
    let chunk_size = (jobs.len() + nthreads - 1) / nthreads;

    thread::scope(|s| {
        for chunk in jobs.chunks(chunk_size.max(1)) {
            let err_map_ref = &error_map;
            s.spawn(move || {
                for (src_path, dst_path, dst_err, no_err) in chunk {
                    let raw = fs::read_to_string(src_path).unwrap_or_else(|e| panic!("read {}: {}", src_path, e));
                    let mut plain = strip_flow(&raw);
                    if do_strip_strict {
                        plain = strip_use_strict(&plain);
                    }
                    if let Some(de) = dst_err {
                        fs::write(dst_path, &plain).unwrap_or_else(|e| panic!("write {}: {}", dst_path, e));
                        let minified = if let Some(ref map) = err_map_ref {
                            minify_error_codes(&plain, map)
                        } else {
                            plain
                        };
                        fs::write(de, minified).unwrap_or_else(|e| panic!("write {}: {}", de, e));
                    } else {
                        let out = if !no_err {
                            if let Some(ref map) = err_map_ref {
                                minify_error_codes(&plain, map)
                            } else {
                                plain
                            }
                        } else {
                            plain
                        };
                        fs::write(dst_path, out).unwrap_or_else(|e| panic!("write {}: {}", dst_path, e));
                    }
                }
            });
        }
    });
}
