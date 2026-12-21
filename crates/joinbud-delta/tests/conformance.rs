//! Replays the conformance logs written by the JavaScript tests of `@joinbud/delta`
//! (`packages/delta/conformance`) and checks this port produces the same state after every
//! step.
use joinbud_delta::collections::{Collection, View};
use joinbud_delta::{Computed, Signal, Subscription, batch};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

fn log(name: &str) -> Value {
    let path = format!(
        "{}/../../packages/delta/conformance/{name}",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(&path).expect("conformance log present"))
        .expect("valid JSON")
}

#[derive(Clone, Debug, PartialEq)]
struct Item {
    id: String,
    quantity: i64,
    price: i64,
    department: String,
    active: bool,
}

fn item(row: &Value) -> Item {
    Item {
        id: row["id"].as_str().expect("id").to_string(),
        quantity: row["quantity"].as_i64().expect("quantity"),
        price: row["unitPriceMinor"].as_i64().expect("price"),
        department: row["department"].as_str().expect("department").to_string(),
        active: row["active"].as_bool().expect("active"),
    }
}

fn apply(items: &Collection<String, Item>, op: &Value) {
    match op["op"].as_str().expect("op") {
        "insert" => items.insert(item(&op["row"])).expect("valid insert"),
        "upsert" => items.upsert(item(&op["row"])),
        "patch" => {
            let changes = op["changes"].as_object().expect("changes");
            items
                .patch(&op["key"].as_str().expect("key").to_string(), |row| {
                    for (field, value) in changes {
                        match field.as_str() {
                            "quantity" => row.quantity = value.as_i64().expect("number"),
                            "unitPriceMinor" => row.price = value.as_i64().expect("number"),
                            "department" => {
                                row.department = value.as_str().expect("text").to_string()
                            }
                            "active" => row.active = value.as_bool().expect("flag"),
                            other => panic!("unexpected field {other}"),
                        }
                    }
                })
                .expect("valid patch");
        }
        "remove" => {
            items.remove(&op["key"].as_str().expect("key").to_string());
        }
        "clear" => items.clear(),
        "replaceAll" => items
            .replace_all(op["rows"].as_array().expect("rows").iter().map(item))
            .expect("valid replaceAll"),
        other => panic!("unexpected op {other}"),
    }
}

#[test]
fn collections_v1() {
    let log = log("collections-v1.json");
    let ops = log["ops"].as_array().expect("ops");
    let expected = log["expected"].as_array().expect("expected");
    let items = Collection::new(|row: &Item| row.id.clone());
    let amount = |row: &Item| row.quantity * row.price;
    let active = items.filter(|row| row.active);
    let groups = active.group_by(|row| row.department.clone()).sum(amount);
    let total = items.sum(amount);
    let mut step = 0;
    while step < ops.len() {
        // The JavaScript run applies the op at each index 6, 13, 20, … and the next two as one
        // batch; this engine has no batches, and the state after the group is the same.
        let count = if step % 7 == 6 {
            3.min(ops.len() - step)
        } else {
            1
        };
        for op in &ops[step..step + count] {
            apply(&items, op);
        }
        step += count;
        let mut rows: Vec<Value> = groups
            .snapshot()
            .into_iter()
            .map(|group| serde_json::json!([group.key, group.count, group.value().expect("fits")]))
            .collect();
        rows.sort_by(|a, b| a[0].as_str().cmp(&b[0].as_str()));
        let actual = serde_json::json!({
            "size": items.len(),
            "total": total.value().expect("fits"),
            "activeCount": active.len(),
            "groups": rows,
        });
        assert_eq!(actual, expected[step - 1], "after op {}", step - 1);
    }
}

#[derive(Clone, Debug, PartialEq)]
struct Department {
    id: String,
    name: String,
    floor: i64,
}

fn ids(view: &View<String, Item>) -> String {
    view.snapshot()
        .iter()
        .map(|row| row.id.as_str())
        .collect::<Vec<_>>()
        .join(" ")
}

#[test]
fn ordered_joins_v1() {
    let log = log("ordered-joins-v1.json");
    let steps = log["steps"].as_array().expect("steps");
    let expected = log["expected"].as_array().expect("expected");
    let items = Collection::new(|row: &Item| row.id.clone());
    let departments = Collection::new(|row: &Department| row.id.clone());
    let sorted = items.sort_by(|a, b| b.price.cmp(&a.price));
    let page = sorted.limit(5, 2);
    let cheapest = items
        .filter(|row| row.active)
        .sort_by(|a, b| a.price.cmp(&b.price))
        .limit(1, 0);
    let min = items.min(|row| row.quantity);
    let max = items.max(|row| row.department.clone());
    let distinct = items.distinct(|row| row.department.clone());
    let inner = items.join(
        &departments.view(),
        |row| row.department.clone(),
        |row| row.name.clone(),
    );
    let left = items.left_join(
        &departments.view(),
        |row| row.department.clone(),
        |row| row.name.clone(),
    );
    let pairs = |view: &View<_, joinbud_delta::Joined<Item, Department>>| {
        let mut out: Vec<String> = view
            .snapshot()
            .iter()
            .map(|pair| match &pair.right {
                Some(room) => format!("{}:{}:{}", pair.left.id, room.id, room.floor),
                None => format!("{}:-:", pair.left.id),
            })
            .collect();
        out.sort();
        out
    };
    for (index, step) in steps.iter().enumerate() {
        apply(&items, &step["item"]);
        let change = &step["department"];
        match change["op"].as_str() {
            Some("upsert") => departments.upsert(Department {
                id: change["row"]["id"].as_str().expect("id").to_string(),
                name: change["row"]["name"].as_str().expect("name").to_string(),
                floor: change["row"]["floor"].as_i64().expect("floor"),
            }),
            Some("remove") => {
                departments.remove(&change["key"].as_str().expect("key").to_string());
            }
            _ => {}
        }
        let mut counts: Vec<String> = distinct
            .snapshot()
            .iter()
            .map(|group| format!("{}={}", group.key, group.count))
            .collect();
        counts.sort();
        let actual = serde_json::json!({
            "sorted": ids(&sorted),
            "page": ids(&page),
            "cheapest": ids(&cheapest),
            "min": min.value(),
            "max": max.value(),
            "distinct": counts,
            "inner": pairs(&inner),
            "left": pairs(&left),
        });
        assert_eq!(actual, expected[index], "after step {index}");
    }
}

enum Node {
    Source(Signal<i64>),
    Derived(Computed<i64>),
}
impl Node {
    fn get(&self) -> i64 {
        match self {
            Node::Source(signal) => signal.get(),
            Node::Derived(computed) => computed.get(),
        }
    }
    fn peek(&self) -> i64 {
        match self {
            Node::Source(signal) => signal.peek(),
            Node::Derived(computed) => computed.peek(),
        }
    }
    fn subscribe(&self, listener: impl Fn(&i64) + 'static) -> Subscription {
        match self {
            Node::Source(signal) => signal.subscribe(listener),
            Node::Derived(computed) => computed.subscribe(listener),
        }
    }
}

#[test]
fn kernel_v1() {
    let log = log("kernel-v1.json");
    for (graph_index, graph) in log["graphs"].as_array().expect("graphs").iter().enumerate() {
        let mut nodes: Vec<Rc<Node>> = Vec::new();
        let sources: Vec<Signal<i64>> = graph["sources"]
            .as_array()
            .expect("sources")
            .iter()
            .map(|value| Signal::new(value.as_i64().expect("number")))
            .collect();
        for source in &sources {
            nodes.push(Rc::new(Node::Source(source.clone())));
        }
        for rule in graph["derived"].as_array().expect("derived") {
            let picks: Vec<usize> = rule["picks"]
                .as_array()
                .expect("picks")
                .iter()
                .map(|p| p.as_u64().expect("pick") as usize)
                .collect();
            let modulus = rule["mod"].as_i64().expect("mod");
            let earlier = nodes.clone();
            nodes.push(Rc::new(Node::Derived(Computed::new(move || {
                let first = earlier[picks[0]].get();
                let order: Vec<usize> = if first % 2 != 0 {
                    picks.iter().rev().copied().collect()
                } else {
                    picks.clone()
                };
                let mut total = 0;
                for pick in order {
                    let value = earlier[pick].get();
                    total += value;
                    if value % modulus == 0 {
                        break;
                    }
                }
                total
            }))));
        }
        let delivered: Rc<RefCell<Vec<(usize, i64)>>> = Rc::default();
        let mut subscriptions: BTreeMap<usize, Subscription> = BTreeMap::new();
        let steps = graph["steps"].as_array().expect("steps");
        let expected = graph["expected"].as_array().expect("expected");
        for (index, step) in steps.iter().enumerate() {
            delivered.borrow_mut().clear();
            let number = |field: &str| step[field].as_u64().expect("index") as usize;
            match step["op"].as_str().expect("op") {
                "set" => sources[number("source")].set(step["value"].as_i64().expect("value")),
                "batch" => batch(|| {
                    for pair in step["sets"].as_array().expect("sets") {
                        let source = pair[0].as_u64().expect("source") as usize;
                        sources[source].set(pair[1].as_i64().expect("value"));
                    }
                }),
                "subscribe" => {
                    let at = number("node");
                    let sink = delivered.clone();
                    subscriptions.insert(
                        at,
                        nodes[at].subscribe(move |value| sink.borrow_mut().push((at, *value))),
                    );
                }
                "unsubscribe" => {
                    subscriptions.remove(&number("node"));
                }
                "read" => {
                    let at = number("node");
                    assert_eq!(
                        nodes[at].get(),
                        expected[index]["values"][at],
                        "graph {graph_index} step {index}"
                    );
                }
                other => panic!("unexpected op {other}"),
            }
            let mut got = delivered.borrow().clone();
            got.sort_by_key(|(at, _)| *at);
            let want: Vec<(usize, i64)> = expected[index]["delivered"]
                .as_array()
                .expect("delivered")
                .iter()
                .map(|pair| {
                    (
                        pair[0].as_u64().expect("node") as usize,
                        pair[1].as_i64().expect("value"),
                    )
                })
                .collect();
            assert_eq!(got, want, "graph {graph_index} step {index}: deliveries");
            let values: Vec<i64> = nodes.iter().map(|node| node.peek()).collect();
            let want: Vec<i64> = expected[index]["values"]
                .as_array()
                .expect("values")
                .iter()
                .map(|v| v.as_i64().expect("value"))
                .collect();
            assert_eq!(values, want, "graph {graph_index} step {index}: values");
        }
    }
}
