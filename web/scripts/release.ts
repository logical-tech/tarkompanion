// Builds everything and makes the archive for the Forge in release/. Run it with "bun run release" in web/.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const web = resolve(import.meta.dir, "..");
const root = resolve(web, "..");
const identity = readFileSync(join(root, "Identity.cs"), "utf8");
const version = /Version = "([^"]+)"/.exec(identity)![1]!;
for (const project of ["mod/Tarkompanion.csproj", "client/Tarkompanion.Client.csproj"])
  if (!readFileSync(join(root, project), "utf8").includes(`<Version>${version}</Version>`)) throw new Error(`${project} has another version than Identity.cs`);

function run(command: string[], cwd = web) {
  console.log("> " + command.join(" "));
  const { exitCode } = Bun.spawnSync(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if (exitCode !== 0) throw new Error(`stopped: ${command[0]} answered ${exitCode}`);
}

const out = join(root, "release");
const files = join(out, "files");
rmSync(files, { recursive: true, force: true });
const mod = join(files, "SPT_Runtime/user/mods/Tarkompanion");
const plugin = join(files, "BepInEx/plugins/Tarkompanion");
for (const folder of [join(mod, "site"), plugin]) mkdirSync(folder, { recursive: true });

run(["bun", "run", "check"]);
run(["bun", "run", "build"]);

// The page goes inside the program, see src/server/pages.ts
const pages = [...new Bun.Glob("**/*").scanSync(join(web, "dist"))].map((path) => path.replaceAll("\\", "/")).sort();
const packing = join(web, "dist-entry");
rmSync(packing, { recursive: true, force: true });
mkdirSync(packing);
writeFileSync(
  join(packing, "pages.ts"),
  [
    'import { packed } from "../src/server/pages.ts";',
    ...pages.map((path, index) => `import file${index} from ${JSON.stringify("../dist/" + path)} with { type: "file" };`),
    ...pages.map((path, index) => `packed.set(${JSON.stringify("/" + path)}, file${index} as unknown as string);`),
  ].join("\n"),
);
writeFileSync(join(packing, "main.ts"), 'import "./pages.ts";\nimport "../src/server/index.ts";\n');
run(["bun", "build", "--compile", "--target=bun-windows-x64-baseline", "--define", `process.env.TARKOMPANION_VERSION=${JSON.stringify(version)}`, "dist-entry/main.ts", "--outfile", join(mod, "site/Tarkompanion.Site.exe")]);
run(["dotnet", "build", "mod", "-c", "Release", "-nologo", "-clp:NoSummary"], root);
run(["dotnet", "build", "client", "-c", "Release", "-nologo", "-clp:NoSummary"], root);

cpSync(join(web, "drizzle"), join(mod, "site/drizzle"), { recursive: true });
cpSync(join(root, "mod/bin/Release/net10.0/Tarkompanion.dll"), join(mod, "Tarkompanion.dll"));
cpSync(join(root, "client/bin/Release/net10.0/Tarkompanion.Client.dll"), join(plugin, "Tarkompanion.Client.dll"));

// What helps while developing must stay out, see client/Plugin.cs
if (readFileSync(join(plugin, "Tarkompanion.Client.dll")).includes("EnableDevTools")) throw new Error("the game mod was built with the developer tools");

// Licences of everything that ends up in the program and in the page
const licences = [
  "Tarkompanion is under the MIT licence, see LICENSE. It contains the work of others:",
  "Place names on the maps, and the areas and floor heights of the indoor ones, from tarkov.dev, https://github.com/the-hideout/tarkov-dev\n\n" + readFileSync(join(web, "src/client/LICENSE-tarkov-dev.txt"), "utf8"),
  "Tarkompanion.Site.exe contains the Bun runtime (MIT), which includes JavaScriptCore (LGPL-2) and other libraries.\nLicences and sources: https://github.com/oven-sh/bun/blob/main/LICENSE.md",
];
const seen = new Set<string>();
function collect(name: string, from: string) {
  let folder = from;
  while (!existsSync(join(folder, "node_modules", name, "package.json"))) {
    const up = resolve(folder, "..");
    // Optional ones for other systems are not installed
    if (up === folder) return;
    folder = up;
  }
  const at = join(folder, "node_modules", name);
  if (seen.has(at)) return;
  seen.add(at);
  const about = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
  const file = readdirSync(at).find((entry) => /^(licen[sc]e|copying)/i.test(entry));
  licences.push(`${about.name} ${about.version} (${about.license ?? "see its page"})\n\n` + (file ? readFileSync(join(at, file), "utf8") : `No licence file in the package. ${about.homepage ?? about.repository?.url ?? ""}`));
  for (const next of Object.keys(about.dependencies ?? {})) collect(next, at);
}
const about = JSON.parse(readFileSync(join(web, "package.json"), "utf8"));
for (const name of [...Object.keys(about.dependencies), "tailwindcss"]) collect(name, web);

for (const folder of [mod, plugin]) {
  cpSync(join(root, "LICENSE"), join(folder, "LICENSE"));
  writeFileSync(join(folder, "THIRD-PARTY.txt"), (folder === mod ? licences : licences.slice(0, 2)).map((text) => text.trim()).join("\n\n" + "-".repeat(70) + "\n\n") + "\n");
}
cpSync(join(root, "README.md"), join(mod, "README.md"));

// SPT would not load the mod
const old = [...new Bun.Glob("**/*.{js,ts,mjs,cjs}").scanSync(files)];
if (old.length) throw new Error(`scripts in the package: ${old.join(", ")}`);

const zip = join(out, `Tarkompanion-${version}.zip`);
rmSync(zip, { force: true });
// The tar of Windows writes a zip with paths every program understands
run([join(process.env.SystemRoot!, "System32/tar.exe"), "-a", "-c", "-f", zip, "-C", files, "SPT_Runtime", "BepInEx"], out);
const bytes = await Bun.file(zip).bytes();
const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
// What a site already installed needs to put this version in place by itself, see src/server/updates.ts. It goes in the GitHub release too.
const spt = /SptVersion .*?new\("([^"]+)"\)/.exec(readFileSync(join(root, "mod/ModMetadata.cs"), "utf8"))![1]!;
writeFileSync(join(out, "update.json"), JSON.stringify({ version, spt, sha256 }, null, 2));
console.log(`${zip}\n${(bytes.length / 1048576).toFixed(1)} MB, ${seen.size} packages, SHA-256 ${sha256}\nPut in the GitHub release: the zip and update.json`);
