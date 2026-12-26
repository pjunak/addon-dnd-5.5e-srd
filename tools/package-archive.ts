import { ZipArchive } from "archiver";
import { createWriteStream } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export async function packageFiles(directory: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await packageFiles(filename)));
    else if (entry.isFile()) found.push(filename);
    else throw new Error(`Unsupported package entry: ${filename}`);
  }
  return found.sort();
}

export async function createArchive(source: string, destination: string): Promise<void> {
  await new Promise<void>((resolveArchive, rejectArchive) => {
    const output = createWriteStream(destination, { flags: "wx" });
    const archive = new ZipArchive({ zlib: { level: 9 } });
    output.once("close", resolveArchive);
    output.once("error", rejectArchive);
    archive.once("warning", rejectArchive);
    archive.once("error", rejectArchive);
    archive.pipe(output);
    void (async () => {
      // Build identity follows contents, never checkout/staging timestamps or modes.
      for (const filename of await packageFiles(source)) {
        archive.append(await readFile(filename), {
          name: relative(source, filename).split(sep).join("/"),
          date: new Date("2000-01-01T00:00:00Z"),
          mode: 0o644,
        });
      }
      await archive.finalize();
    })().catch(rejectArchive);
  });
}
