#[tauri::command]
fn mark(name: String) {
    println!("bench:{name}");
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![mark])
        .run(tauri::generate_context!())
        .expect("run the benchmark window");
}
