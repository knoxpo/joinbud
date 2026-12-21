use joinbud_decorators::lower;
use std::path::Path;

const IMPORT: &str = "\nimport { __jbDecorate } from '@joinbud/decorators';\n";

fn run(src: &str) -> joinbud_decorators::Lowered {
    lower(Path::new("src/users.ts"), src)
}

fn codes(src: &str) -> Vec<&'static str> {
    run(src).diagnostics.iter().map(|p| p.code).collect()
}

#[test]
fn stacked_decorators_keep_source_order() {
    let pad = " ".repeat(19);
    let out = run(
        "@path('/users/:id')\n@cache({ ttl: 60 })\nexport async function getUser(id: string) { return id; }\n",
    );
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    assert_eq!(
        out.code,
        format!(
            "export const getUser = __jbDecorate({pad}\n{pad}\n       async function getUser(id: string) {{ return id; }}, [path('/users/:id'), cache({{ ttl: 60 }})], {{ kind: 'function', name: 'getUser', module: 'src/users.ts' }});\n{IMPORT}"
        )
    );
}

#[test]
fn export_forms() {
    let meta = |n: &str| format!("{{ kind: 'function', name: '{n}', module: 'src/users.ts' }}");
    assert_eq!(
        run("@a function f() {}").code,
        format!(
            "const f = __jbDecorate(function f() {{}}, [a], {});{IMPORT}",
            meta("f")
        )
    );
    assert_eq!(
        run("@a.b export function f() {}").code,
        format!(
            "export const f = __jbDecorate(       function f() {{}}, [a.b], {});{IMPORT}",
            meta("f")
        )
    );
    assert_eq!(
        run("@a() export default function f() {}").code,
        format!(
            "export default __jbDecorate(               function f() {{}}, [a()], {});{IMPORT}",
            meta("f")
        )
    );
    assert_eq!(
        run("@a export default async function () {}").code,
        format!(
            "export default __jbDecorate(               async function () {{}}, [a], {});{IMPORT}",
            meta("default")
        )
    );
    assert_eq!(
        run("@(x[0]) async function f<T>(v: T): Promise<T> { return v; }").code,
        format!(
            "const f = __jbDecorate(async function f<T>(v: T): Promise<T> {{ return v; }}, [(x[0])], {});{IMPORT}",
            meta("f")
        )
    );
}

#[test]
fn an_existing_jb_decorate_import_is_not_repeated() {
    let src = "import { __jbDecorate } from '@joinbud/decorators';\n@a function f() {}\n";
    let out = run(src);
    assert_eq!(
        out.code.matches("import { __jbDecorate }").count(),
        1,
        "{}",
        out.code
    );
}

#[test]
fn import_goes_after_the_last_line() {
    let out = run("'use joinbud';\n@a function f() {}");
    assert!(out.code.starts_with("'use joinbud';\n"), "{}", out.code);
    assert!(out.code.ends_with(IMPORT), "{}", out.code);
}

#[test]
fn check_mode_keeps_the_function_as_written() {
    use joinbud_decorators::{Mode, lower_with};
    let src = "@path('/u')\n@cache(60)\nexport async function getUser(id: string) { return id; }\n";
    let out = lower_with(std::path::Path::new("src/users.ts"), src, Mode::Check);
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    assert_eq!(
        out.code,
        format!(
            "           \n          \nexport async function getUser(id: string) {{ return id; }}\n\n;__jbDecorate(getUser, [path('/u'), cache(60)], {{ kind: 'function', name: 'getUser', module: 'src/users.ts' }});{IMPORT}"
        )
    );
    let suffix = out.edits.iter().find(|e| !e.copies.is_empty()).unwrap();
    for &(at, from, len) in &suffix.copies {
        let (at, from, len) = (at as usize, from as usize, len as usize);
        assert_eq!(&suffix.text[at..at + len], &src[from..from + len]);
    }
    let anonymous = lower_with(
        std::path::Path::new("a.ts"),
        "@a\nexport default function () {}",
        Mode::Check,
    );
    assert!(
        anonymous
            .code
            .contains("export default function () {}\n;[a];"),
        "{}",
        anonymous.code
    );
    // Every authored byte keeps its offset; only the tail is new.
    assert!(out.code.starts_with(&format!("{}\n", " ".repeat(11))));
    assert_eq!(&out.code[22..src.len()], &src[22..]);
}

#[test]
fn at_inside_strings_comments_templates_and_regex_is_untouched() {
    for src in [
        "const s = '@a function f() {}';",
        "const s = \"@a function f() {}\";",
        "// @a function f() {}\nconst x = 1;",
        "/* @a\nfunction f() {} */",
        "const t = `@a function f() {}`;",
        "const t = `${'x'} @a function f() {}`;",
        "const r = /@a function/;",
        "@sealed class A { @log m() {} }",
        "const email = 'me@example.com';",
    ] {
        let out = run(src);
        assert_eq!(out.code, src);
        assert!(out.edits.is_empty() && out.diagnostics.is_empty(), "{src}");
    }
    // A real decorator after them still lowers.
    let out = run("const t = `@x ${`@y`}`; // @z\n@a function f() {}");
    assert_eq!(out.edits.len(), 3);
    assert!(out.code.contains("[a]"));
}

#[test]
fn function_keeps_its_line_and_column() {
    let src = "const a = 1;\n  @x\n  @y('z')\n  export function f() {\n    throw 1;\n  }\nf();\n";
    let out = run(src);
    let line = |code: &str, needle: &str| {
        let at = code.find(needle).unwrap();
        let before = &code[..at];
        (
            before.matches('\n').count(),
            at - before.rfind('\n').map_or(0, |i| i + 1),
        )
    };
    for needle in ["function f()", "throw 1;", "f();"] {
        assert_eq!(
            line(&out.code, needle),
            line(src, needle),
            "{needle}\n{}",
            out.code
        );
    }
}

#[test]
fn no_decorators_is_byte_identical() {
    let src = "export function f(a: number) { return a / 2 / 3; }\nconst e = 'a@b';\n";
    let out = run(src);
    assert_eq!(out.code, src);
    assert!(out.edits.is_empty() && out.diagnostics.is_empty());
}

#[test]
fn jb_dec_001_unsupported_targets() {
    assert_eq!(
        codes("function outer() { @a function inner() {} }"),
        ["JB-DEC-001"]
    );
    assert_eq!(
        codes("@a function f(x: string): void;\nfunction f(x: any) {}"),
        ["JB-DEC-001"]
    );
    assert_eq!(
        codes("function f(x: string): void;\n@a function f(x: any) {}"),
        ["JB-DEC-001"]
    );
    assert_eq!(codes("@a declare function f(): void;"), ["JB-DEC-001"]);
    assert_eq!(codes("@a const f = () => 1;"), ["JB-DEC-001"]);
    assert_eq!(codes("@a export const f = async () => 1;"), ["JB-DEC-001"]);
    // The decorator is dropped so later passes still parse.
    let out = run("@a const f = () => 1;");
    assert_eq!(out.code, "   const f = () => 1;");
    assert_eq!(out.diagnostics[0].span.start, 0);
}

#[test]
fn jb_dec_002_use_before_declaration() {
    let out = run("f();\n@a function f() {}");
    assert_eq!(
        out.diagnostics.iter().map(|p| p.code).collect::<Vec<_>>(),
        ["JB-DEC-002"]
    );
    assert_eq!(
        (out.diagnostics[0].span.start, out.diagnostics[0].span.end),
        (0, 1)
    );
    // Deferred uses, type uses, export lists and later uses are fine.
    assert!(codes("export { f };\nfunction g() { return f(); }\ntype T = typeof f;\n@a function f() {}\nf();").is_empty());
}

#[test]
fn module_path_is_quoted() {
    let out = lower(Path::new("it's\\x.ts"), "@a function f() {}");
    assert!(
        out.code.contains("module: 'it\\'s\\\\x.ts'"),
        "{}",
        out.code
    );
}
