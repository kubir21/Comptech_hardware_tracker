import { rm } from "node:fs/promises";
import { afterAll, describe, expect, it } from "vitest";
import { dataRoot, readStored, removeStored, resolveStored, saveBuffer } from "@/lib/storage";

afterAll(() => rm(dataRoot(), { recursive: true, force: true }));

describe("storage", () => {
  it("saves under a random name and reads it back", async () => {
    const rel = await saveBuffer("photos", Buffer.from("abc"), "jpg");
    expect(rel).toMatch(/^photos\/[0-9a-f-]{36}\.jpg$/);
    expect((await readStored(rel)).toString()).toBe("abc");
    await removeStored(rel);
    await expect(readStored(rel)).rejects.toThrow();
  });

  it("removing a missing file is not an error", async () => {
    await expect(removeStored("photos/00000000-0000-0000-0000-000000000000.jpg")).resolves.toBeUndefined();
    await expect(removeStored(null)).resolves.toBeUndefined();
  });

  it.each([
    "../etc/passwd",
    "photos/../../etc/passwd",
    "/etc/passwd",
    "photos/abc.jpg",
    "other/00000000-0000-0000-0000-000000000000.jpg",
    "photos/00000000-0000-0000-0000-000000000000.jpg/../../x",
    "photos/00000000-0000-0000-0000-000000000000.exe",
    "",
  ])("refuses unsafe path %j", (rel) => {
    expect(() => resolveStored(rel)).toThrow();
  });
});
