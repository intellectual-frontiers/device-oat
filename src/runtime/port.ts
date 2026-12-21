/** The one runtime port. Bun APIs are used here and nowhere else; everything else reaches the host through web standards and node: built-ins. `bun run lint` fails on a direct Bun API anywhere else (article art-runtime). */
export { $ } from "bun";
