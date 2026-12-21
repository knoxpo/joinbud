//! Rows by key, iterated in insertion order: what a JavaScript `Map` gives the JS engine.
use std::collections::HashMap;
use std::hash::Hash;

/// Keyed rows in insertion order. Replacing a row keeps its position.
#[derive(Clone, Debug)]
pub struct Rows<K, V> {
    slots: Vec<Option<(K, V)>>,
    index: HashMap<K, usize>,
}

impl<K: Clone + Eq + Hash, V> Default for Rows<K, V> {
    fn default() -> Self {
        Self {
            slots: Vec::new(),
            index: HashMap::new(),
        }
    }
}

impl<K: Clone + Eq + Hash, V> Rows<K, V> {
    /// Number of rows.
    pub fn len(&self) -> usize {
        self.index.len()
    }

    /// The row under `key`.
    pub fn get(&self, key: &K) -> Option<&V> {
        let slot = *self.index.get(key)?;
        self.slots[slot].as_ref().map(|(_, value)| value)
    }

    /// Whether `key` is present.
    pub fn contains(&self, key: &K) -> bool {
        self.index.contains_key(key)
    }

    /// Insert at the end, or replace in place. Returns the previous row.
    pub fn set(&mut self, key: K, value: V) -> Option<V> {
        if let Some(&slot) = self.index.get(&key) {
            let entry = self.slots[slot].as_mut().expect("indexed slot is filled");
            return Some(std::mem::replace(&mut entry.1, value));
        }
        self.index.insert(key.clone(), self.slots.len());
        self.slots.push(Some((key, value)));
        None
    }

    /// Remove and return the row under `key`.
    pub fn remove(&mut self, key: &K) -> Option<V> {
        let slot = self.index.remove(key)?;
        let (_, value) = self.slots[slot].take().expect("indexed slot is filled");
        // Compact once holes outnumber rows, so iteration stays proportional to the rows.
        if self.slots.len() > 32 && self.index.len() * 2 < self.slots.len() {
            self.slots.retain(Option::is_some);
            for (at, entry) in self.slots.iter().enumerate() {
                let (key, _) = entry.as_ref().expect("retained slot is filled");
                self.index.insert(key.clone(), at);
            }
        }
        Some(value)
    }

    /// Rows in insertion order.
    pub fn iter(&self) -> impl Iterator<Item = (&K, &V)> {
        self.slots.iter().flatten().map(|(key, value)| (key, value))
    }

    /// Keys in insertion order.
    pub fn keys(&self) -> impl Iterator<Item = &K> {
        self.iter().map(|(key, _)| key)
    }
}

#[cfg(test)]
mod tests {
    use super::Rows;

    #[test]
    fn insertion_order_survives_replacement_removal_and_compaction() {
        let mut rows = Rows::default();
        for key in 0..100 {
            rows.set(key, key * 10);
        }
        rows.set(5, 555);
        for key in 10..90 {
            rows.remove(&key);
        }
        let keys: Vec<_> = rows.keys().copied().collect();
        assert_eq!(keys, (0..10).chain(90..100).collect::<Vec<_>>());
        assert_eq!(rows.get(&5), Some(&555));
        assert_eq!(rows.len(), 20);
        rows.set(50, 1);
        assert_eq!(rows.keys().last(), Some(&50));
    }
}
