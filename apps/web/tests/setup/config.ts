import { plugin } from "bun";

/** The build configuration a unit test reads unless it names its own: the example one. */
plugin({
  name: "ahand-config (example)",
  setup(build) {
    build.module("virtual:ahand-config", async () => ({ contents: `export default ${await Bun.file(`${import.meta.dir}/../../src/config/config.example.json`).text()};`, loader: "js" }));
  },
});
