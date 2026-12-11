import { describe, expect, it } from "vitest";
import { assetId, collectAssets, isAssetId, memoryAssetStore } from "./assets";

const bytes = (...values: number[]) => new Uint8Array(values);

describe("asset ids", () => {
  it("are the SHA-256 of the bytes in hex", async () => {
    // SHA-256 of the empty string and of "abc".
    expect(await assetId(bytes())).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(await assetId(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("are recognised by shape", () => {
    expect(isAssetId("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")).toBe(true);
    expect(isAssetId("E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855")).toBe(false);
    expect(isAssetId("../autosave.json")).toBe(false);
    expect(isAssetId(42)).toBe(false);
  });
});

describe("memory asset store", () => {
  it("stores bytes under their hash and gives them back", async () => {
    const store = memoryAssetStore();
    const id = await store.put(bytes(1, 2, 3));
    expect(id).toBe(await assetId(bytes(1, 2, 3)));
    expect(await store.get(id)).toEqual(bytes(1, 2, 3));
    expect(await store.has(id)).toBe(true);
    expect(await store.ids()).toEqual([id]);
  });

  it("keeps one copy of the same bytes, and a copy the caller can't change", async () => {
    const store = memoryAssetStore();
    const original = bytes(9, 8, 7);
    const a = await store.put(original);
    const b = await store.put(bytes(9, 8, 7));
    expect(a).toBe(b);
    original[0] = 0;
    expect(await store.get(a)).toEqual(bytes(9, 8, 7));
    expect(await store.ids()).toHaveLength(1);
  });

  it("answers null for ids it doesn't have", async () => {
    const store = memoryAssetStore();
    expect(await store.get("0".repeat(64))).toBeNull();
    expect(await store.get("not an id")).toBeNull();
    expect(await store.has("0".repeat(64))).toBe(false);
  });

  it("deletes", async () => {
    const store = memoryAssetStore();
    const id = await store.put(bytes(5));
    await store.delete(id);
    expect(await store.get(id)).toBeNull();
    expect(await store.ids()).toEqual([]);
  });
});

describe("collecting unused assets", () => {
  it("deletes only unused assets older than the minimum age", async () => {
    const store = memoryAssetStore();
    const used = await store.put(bytes(1));
    const unused = await store.put(bytes(2));
    const now = Date.now();
    // Just written: kept for now.
    expect(await collectAssets(store, new Set([used]), 60_000, now)).toEqual([]);
    // An hour later it goes; the one in use stays.
    expect(await collectAssets(store, new Set([used]), 60_000, now + 3_600_000)).toEqual([unused]);
    expect(await store.ids()).toEqual([used]);
  });
});
