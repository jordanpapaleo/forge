//! Builds Forge's ~/.agents plugin and prints its path (for checking what
//! Claude Code loads): `cargo run -p forge-core --example agents_plugin -- <agents> <claude> <out>`

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [agents, claude, out] = args.as_slice() else {
        eprintln!("usage: agents_plugin <agents-root> <claude-root> <out-dir>");
        std::process::exit(2);
    };
    let cfg = forge_core::agents_config::scan(agents.as_ref(), claude.as_ref());
    match forge_core::agents_config::build_plugin(&cfg, out.as_ref()) {
        Ok(Some(dir)) => println!("{}", dir.display()),
        Ok(None) => println!("(nothing to add)"),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
