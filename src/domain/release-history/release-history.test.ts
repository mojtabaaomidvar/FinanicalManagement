import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareReleaseVersions, filterReleaseDomains, projectReleaseHistory, requireReleaseEntry, validateReleaseHistory, type ReleaseHistory } from "./release-history";

const source = JSON.parse(readFileSync(new URL("../../../release-history.json", import.meta.url), "utf8"));
const history = () => structuredClone(source) as ReleaseHistory;

describe("release history", () => {
  it("allows legacy data and filters many-to-many links after audience and version selection", () => {
    const data = history();
    const [first, second, third] = data.releases.filter(item => item.component === "pwa");
    first.domains = ["wallet", "security"];
    second.domains = ["security"];
    delete third.domains;
    data.releases.find(item => item.component === "api")!.domains = ["wallet"];
    const fixture = { ...data, releases: [first, second, third, data.releases.find(item => item.component === "api")!] };
    const pwa = projectReleaseHistory(validateReleaseHistory(fixture), "pwa", first.version);
    expect(filterReleaseDomains(pwa, "security").map(item => item.id)).toEqual([first.id, second.id]);
    expect(filterReleaseDomains(pwa, "wallet")).toHaveLength(1);
    expect(filterReleaseDomains(pwa, "")).toHaveLength(3);
    expect(filterReleaseDomains(pwa, "fixes")).toEqual([]);
    expect(filterReleaseDomains(projectReleaseHistory(fixture, "pwa", second.version), "wallet")).toEqual([]);
    expect(filterReleaseDomains(projectReleaseHistory(fixture, "management", "0.4.5"), "wallet")).toHaveLength(2);
    expect(validateReleaseHistory({ schema_version: 1, releases: [third] }).releases[0].domains).toBeUndefined();
  });
  it("validates the reconstructed local history and orders versions numerically", () => {
    const data = validateReleaseHistory(history());
    const projected = projectReleaseHistory(data, "pwa", "0.11.0");
    expect(projected.slice(0, 3).map(item => item.version)).toEqual(["0.11.0", "0.10.0", "0.9.0"]);
    expect(compareReleaseVersions("0.12.0", "0.9.0")).toBeGreaterThan(0);
  });
  it("removes future releases and technical data before the PWA build", () => {
    const data = history();
    data.releases[0].technical_notes.push({ id: "internal-sentinel", text: "TECHNICAL_SENTINEL" });
    const originalNotes = structuredClone(data.releases[0].technical_notes);
    const projected = projectReleaseHistory(data, "pwa", "0.12.0");
    expect(projected.every(item => item.component === "pwa" && !("technical_notes" in item))).toBe(true);
    expect(JSON.stringify(projected)).not.toContain("TECHNICAL_SENTINEL");
    expect(projectReleaseHistory(data, "pwa", "0.11.0").some(item => item.version === "0.12.0")).toBe(false);
    expect(JSON.stringify(projectReleaseHistory(data, "management", "0.3.0"))).toContain("TECHNICAL_SENTINEL");
    expect(data.releases[0].technical_notes).toEqual(originalNotes);
  });
  it("limits application history to the installed major while management retains all majors and components", () => {
    const data = history();
    const template = data.releases.find(item => item.component === "pwa")!;
    for (const version of ["1.0.0", "1.2.2", "1.2.10", "1.3.0", "2.0.0"]) {
      data.releases.push({ ...structuredClone(template), id: `pwa-${version}`, version });
    }
    validateReleaseHistory(data);
    const original = structuredClone(data);
    const application = projectReleaseHistory(data, "pwa", "1.2.10");
    expect(application.map(item => item.version)).toEqual(["1.2.10", "1.2.2", "1.0.0"]);
    expect(application.every(item => item.component === "pwa" && !("technical_notes" in item))).toBe(true);
    expect(projectReleaseHistory(data, "pwa", "0.15.1").every(item => item.version.startsWith("0."))).toBe(true);
    const management = projectReleaseHistory(data, "management", "0.4.1");
    expect(management).toHaveLength(data.releases.length);
    for (const version of ["0.15.1", "1.0.0", "1.2.10", "2.0.0"]) {
      expect(management.some(item => item.component === "pwa" && item.version === version)).toBe(true);
    }
    expect(management.some(item => item.component === "api")).toBe(true);
    expect(management.some(item => item.component === "management")).toBe(true);
    expect(data).toEqual(original);
  });
  it.each([
    (data: ReleaseHistory) => { data.releases[0].domains = ["fixes"]; },
    (data: ReleaseHistory) => { data.releases[0].domains = ["wallet", "wallet"]; },
    (data: ReleaseHistory) => { data.domain_catalog!.push({ id: "wallet", label: "other" }); },
    (data: ReleaseHistory) => { data.domain_catalog!.push({ id: "second", label: " مالی و کیف پول " }); },
    (data: ReleaseHistory) => { data.domain_catalog!.push({ id: "improvements", label: "other" }); },
    (data: ReleaseHistory) => { Object.assign(data.releases[0], { domains: "wallet" }); },
    (data: ReleaseHistory) => data.releases.push(data.releases[0]),
    (data: ReleaseHistory) => { data.releases[0].version = "0.12.0-dev"; },
    (data: ReleaseHistory) => { data.releases[0].released_on = "2026-02-30"; },
    (data: ReleaseHistory) => { data.releases[0].technical_notes.push(data.releases[0].technical_notes[0]); },
    (data: ReleaseHistory) => { Object.assign(data.releases[0], { private_config: "forbidden" }); },
    (data: ReleaseHistory) => { data.releases[0].user_notes = null; },
  ])("rejects malformed or ambiguous release records", change => {
    const data = history(); change(data);
    expect(() => validateReleaseHistory(data)).toThrow();
  });
  it("preserves English and empty text without changing release metadata", () => {
    const data = history();
    data.releases[0].user_notes!.summary = "";
    data.releases.flatMap(release => release.user_notes?.improvements ?? [])[0].text = "English";
    expect(validateReleaseHistory(data).releases[0].notes_status).toBe("complete");
  });
  it("blocks official builds whose component/version is absent or partial", () => {
    const data = history();
    expect(() => requireReleaseEntry(data, "pwa", "0.11.0")).not.toThrow();
    expect(() => requireReleaseEntry(data, "pwa", "99.0.0")).toThrow();
    expect(() => requireReleaseEntry(data, "pwa", "0.4.0")).toThrow();
    expect(() => requireReleaseEntry(data, "management", "0.12.0")).toThrow();
  });
  it("blocks official builds without the current release publication date", () => {
    const data = history();
    delete data.releases.find(item => item.id === "pwa-0.18.1")!.released_on;
    expect(() => requireReleaseEntry(data, "pwa", "0.18.1")).toThrow(/dated/);
    delete data.releases.find(item => item.id === "management-0.4.3")!.released_on;
    expect(() => requireReleaseEntry(data, "management", "0.4.3")).toThrow(/dated/);
  });
  it("includes known publication dates in both offline projections without inventing the legacy date", () => {
    const data = validateReleaseHistory(history());
    expect(data.releases.filter(item => !item.released_on).map(item => item.id)).toEqual(["pwa-0.3.0"]);
    for (const target of ["pwa", "management"] as const) {
      const releases = projectReleaseHistory(data, target, target === "pwa" ? "0.18.1" : "0.4.3");
      expect(releases.find(item => item.id === "pwa-0.18.0")?.released_on).toBe("2026-11-28");
      expect(releases.find(item => item.id === "pwa-0.12.0")?.released_on).toBe("2026-11-26");
      expect(releases.find(item => item.id === "pwa-0.3.0")?.released_on).toBeUndefined();
    }
  });
  it("ships version 18 notes in management and explains the combined version 17 delivery", () => {
    const releases = projectReleaseHistory(history(), "management", "0.4.3");
    expect(releases.find(item => item.id === "pwa-0.18.0")?.user_notes?.improvements
      .find(note => note.id === "includes-version-17")?.text).toContain("ادغام");
    expect(releases.find(item => item.id === "pwa-0.17.0")?.user_notes?.summary).toContain("نسخهٔ ترکیبی ۱۸");
  });
  it("keeps management details out of public notes while retaining them for management", () => {
    const source = history();
    const publicNotes = projectReleaseHistory(source, "pwa", "0.18.0");
    expect(publicNotes.every(item => item.component === "pwa" && !("technical_notes" in item))).toBe(true);
    expect(JSON.stringify(publicNotes)).not.toContain("پنل مدیریت");
    expect(JSON.stringify(projectReleaseHistory(source, "management", "0.4.2"))).toContain("مدیریت");
    expect(publicNotes.find(item => item.id === "pwa-0.16.1")?.user_notes?.improvements
      .find(note => note.id === "major-series")?.text).toBe("برنامه فقط تغییرات سری اصلی نسخهٔ نصب‌شده را نشان می‌دهد.");
  });
});
