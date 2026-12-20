//! Accepted overlays are immutable. A multi-edit notification publishes all changes together.
use joinbud_analysis::Analysis;
use serde::Deserialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
};
use url::Url;

const MAX_DOCUMENT_BYTES: usize = 1024 * 1024;

#[derive(Clone, Copy)]
pub(crate) enum Encoding {
    Utf8,
    Utf16,
    Utf32,
}
impl Encoding {
    pub(crate) fn negotiate(encodings: &Value) -> Self {
        encodings
            .as_array()
            .into_iter()
            .flatten()
            .find_map(|v| match v.as_str()? {
                "utf-8" => Some(Self::Utf8),
                "utf-16" => Some(Self::Utf16),
                "utf-32" => Some(Self::Utf32),
                _ => None,
            })
            .unwrap_or(Self::Utf16)
    }
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Utf8 => "utf-8",
            Self::Utf16 => "utf-16",
            Self::Utf32 => "utf-32",
        }
    }
    pub(crate) fn units(self, c: char) -> usize {
        match self {
            Self::Utf8 => c.len_utf8(),
            Self::Utf16 => c.len_utf16(),
            Self::Utf32 => 1,
        }
    }
}

#[derive(Deserialize)]
pub(crate) struct Position {
    line: usize,
    character: usize,
}
impl Position {
    pub(crate) fn offset(&self, text: &str, encoding: Encoding) -> Result<usize, &'static str> {
        let mut start = 0;
        for _ in 0..self.line {
            let end = text[start..]
                .find(['\r', '\n'])
                .ok_or("line exceeds document")?
                + start;
            start = end
                + if text[end..].starts_with("\r\n") {
                    2
                } else {
                    1
                };
        }
        let line = text[start..].split(['\r', '\n']).next().unwrap_or("");
        let mut units = 0;
        for (byte, c) in line.char_indices() {
            if units == self.character {
                return Ok(start + byte);
            }
            units += encoding.units(c);
            if units > self.character {
                return Err("position splits a Unicode character");
            }
        }
        // LSP defines positions beyond the last character as end-of-line.
        Ok(start + line.len())
    }
}

#[derive(Deserialize)]
struct Range {
    start: Position,
    end: Position,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Change {
    range: Option<Range>,
    range_length: Option<usize>,
    text: String,
}

pub(crate) struct Snapshot {
    pub(crate) text: Arc<str>,
    pub(crate) version: Option<i32>,
    pub(crate) facts: OnceLock<Analysis>,
}
impl Snapshot {
    fn new(text: String, version: Option<i32>) -> Arc<Self> {
        Arc::new(Self {
            text: text.into(),
            version,
            facts: OnceLock::new(),
        })
    }
}

pub(crate) fn path(uri: &str) -> Result<PathBuf, &'static str> {
    let url = Url::parse(uri).map_err(|_| "invalid URI")?;
    if url.scheme() != "file" || url.query().is_some() || url.fragment().is_some() {
        return Err("expected local file URI");
    }
    let path = url.to_file_path().map_err(|_| "invalid local file URI")?;
    if !path.is_absolute()
        || path
            .components()
            .any(|part| part == std::path::Component::ParentDir)
    {
        return Err("invalid file path");
    }
    Ok(path)
}

pub(crate) struct Project {
    pub(crate) uri: String,
    pub(crate) root: PathBuf,
    pub(crate) generation: Arc<AtomicU64>,
    pub(crate) route_cache: Arc<std::sync::Mutex<joinbud_analysis::route_project::Cache>>,
    overlays: HashMap<PathBuf, (Arc<Snapshot>, bool)>,
    saved: HashMap<PathBuf, Arc<Snapshot>>,
}
impl Project {
    pub(crate) fn new(uri: String) -> Result<Self, &'static str> {
        let root = path(&uri)?;
        Ok(Self {
            uri,
            root,
            generation: Arc::new(AtomicU64::new(0)),
            route_cache: Arc::default(),
            overlays: HashMap::new(),
            saved: HashMap::new(),
        })
    }
    fn changed(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
    }
    pub(crate) fn open(
        &mut self,
        file: PathBuf,
        text: String,
        version: i32,
    ) -> Result<(), &'static str> {
        if text.len() > MAX_DOCUMENT_BYTES {
            return Err("document exceeds limit");
        }
        if self.overlays.len() >= 256 {
            return Err("too many open documents");
        }
        if self.overlays.contains_key(&file) {
            return Err("document already open");
        }
        self.overlays
            .insert(file, (Snapshot::new(text, Some(version)), false));
        self.changed();
        Ok(())
    }
    pub(crate) fn change(
        &mut self,
        path: &Path,
        version: i32,
        changes: Vec<Change>,
        encoding: Encoding,
    ) -> Result<(), &'static str> {
        let (previous, needs_full) = self.overlays.get_mut(path).ok_or("document is not open")?;
        if Some(version) <= previous.version {
            return Err("stale document version");
        }
        if changes.is_empty() {
            return Err("empty change list");
        }
        if *needs_full && changes[0].range.is_some() {
            return Err("document requires full text resynchronization");
        }
        let mut text = previous.text.to_string();
        // A rejected incremental batch leaves the last accepted contents intact. The next
        // incremental change could refer to the rejected contents, so require a full replacement.
        self.generation.fetch_add(1, Ordering::AcqRel);
        *needs_full = true;
        for edit in changes {
            if let Some(range) = edit.range {
                let start = range.start.offset(&text, encoding)?;
                let end = range.end.offset(&text, encoding)?;
                let replaced = text.get(start..end).ok_or("inverted edit range")?;
                if edit.range_length.is_some_and(|n| {
                    replaced.chars().map(|c| encoding.units(c)).sum::<usize>() != n
                }) {
                    return Err("rangeLength disagrees with replaced text");
                }
                if text.len() - replaced.len() + edit.text.len() > MAX_DOCUMENT_BYTES {
                    return Err("document exceeds limit");
                }
                text.replace_range(start..end, &edit.text);
            } else {
                if edit.text.len() > MAX_DOCUMENT_BYTES {
                    return Err("document exceeds limit");
                }
                text = edit.text;
            }
        }
        *previous = Snapshot::new(text, Some(version));
        *needs_full = false;
        Ok(())
    }
    pub(crate) fn close(&mut self, path: &Path) {
        if self.overlays.remove(path).is_some() {
            self.changed();
        }
    }
    pub(crate) fn route_overlays(
        &self,
    ) -> Result<joinbud_analysis::route_project::Overlays, &'static str> {
        // A buffer awaiting full-text resync is analyzed from disk rather than failing every
        // request in its project; its own requests still report the resync need.
        self.overlays
            .iter()
            .filter(|(_, (_, needs_full))| !*needs_full)
            .map(|(path, (doc, _))| {
                Ok((
                    path.clone(),
                    (
                        doc.text.clone(),
                        doc.version.expect("open document version"),
                    ),
                ))
            })
            .collect()
    }
    pub(crate) fn saved(&self) {
        self.changed();
    }
    pub(crate) fn snapshot(&mut self, path: &Path) -> Result<Arc<Snapshot>, &'static str> {
        if let Some((doc, needs_full)) = self.overlays.get(path) {
            if *needs_full {
                return Err("document requires full text resynchronization");
            }
            return Ok(doc.clone());
        }
        // A closed buffer falls back to the saved file in this workspace. Resolve links
        // before opening it so an outside path cannot be accessed through a workspace alias.
        let real = path
            .canonicalize()
            .map_err(|_| "saved document unavailable")?;
        if !real.starts_with(
            self.root
                .canonicalize()
                .map_err(|_| "workspace root unavailable")?,
        ) {
            return Err("saved document outside project");
        }
        if !fs::metadata(&real).is_ok_and(|m| m.is_file()) {
            return Err("expected a regular file");
        }
        let file = fs::File::open(&real).map_err(|_| "saved document unavailable")?;
        let mut text = String::new();
        file.take(MAX_DOCUMENT_BYTES as u64 + 1)
            .read_to_string(&mut text)
            .map_err(|_| "saved document requires UTF-8")?;
        if text.len() > MAX_DOCUMENT_BYTES {
            return Err("document exceeds limit");
        }
        if let Some(previous) = self.saved.get(path)
            && previous.text.as_ref() == text
        {
            return Ok(previous.clone());
        }
        if self.saved.len() >= 64 {
            self.saved.clear();
        }
        let snapshot = Snapshot::new(text, None);
        self.saved.insert(path.into(), snapshot.clone());
        self.changed();
        Ok(snapshot)
    }
}
/// Reassign open documents to the most specific remaining root. Editors keep
/// buffers open across workspace-folder changes and generally do not replay didOpen.
pub(crate) fn update_projects(
    projects: &mut Vec<Project>,
    removed: &[PathBuf],
    added: Vec<Project>,
) -> Result<(), &'static str> {
    let mut roots: Vec<PathBuf> = projects
        .iter()
        .filter(|p| !removed.contains(&p.root))
        .map(|p| p.root.clone())
        .collect();
    let mut additions = Vec::new();
    for p in added {
        if !roots.contains(&p.root) {
            roots.push(p.root.clone());
            additions.push(p);
        }
    }
    if roots.len() > 64 {
        return Err("too many workspace folders");
    }
    let mut moving = Vec::new();
    for project in &mut *projects {
        let old = &project.root;
        let size = moving.len();
        moving.extend(project.overlays.extract_if(|path, _| {
            let owner = roots
                .iter()
                .filter(|r| path.starts_with(r))
                .max_by_key(|r| r.components().count());
            owner != Some(old) || removed.contains(old)
        }));
        if moving.len() != size {
            project.changed();
        }
    }
    projects.retain(|p| !removed.contains(&p.root));
    projects.append(&mut additions);
    for (path, snapshot) in moving {
        if let Some(new) = projects
            .iter_mut()
            .filter(|p| path.starts_with(&p.root))
            .max_by_key(|p| p.root.components().count())
        {
            new.overlays.insert(path, snapshot);
            new.changed();
        }
    }
    Ok(())
}

impl Drop for Project {
    fn drop(&mut self) {
        self.changed();
    }
}
