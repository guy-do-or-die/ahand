/** The keeper's commands, run inside the node's container: `docker compose exec node node keeper.js remove 39`. */
import { request } from "node:http";
import { join } from "node:path";

const [command = "", argument] = process.argv.slice(2);
const ask = request({ socketPath: join(process.env.DATA ?? "/data", "keeper.sock"), path: "/", method: "POST", headers: { "content-type": "application/json" } }, (res) => {
  let text = "";
  res.on("data", (part) => (text += part));
  res.on("end", () => {
    console.log(JSON.stringify(JSON.parse(text), null, 2));
    process.exitCode = res.statusCode === 200 ? 0 : 1;
  });
});
ask.on("error", (error) => {
  console.error(`the node does not answer: ${error.message}`);
  process.exitCode = 1;
});
ask.end(JSON.stringify({ command, argument }));
