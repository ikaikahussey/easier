/**
 * Links from a citation to its text. Regulations go to the eCFR, the current official
 * compilation, at the cited paragraph; AIM paragraphs go to the FAA's own pages.
 */

const PART_135: [last: number, subpart: string][] = [
  [43, "A"],
  [129, "B"],
  [185, "C"],
  [229, "D"],
  [255, "E"],
  [273, "F"],
  [301, "G"],
  [355, "H"],
  [399, "I"],
  [443, "J"],
  [507, "K"],
];

/** Where each cited part sits in title 14. */
function folder(part: number, section: number): string | undefined {
  if (part === 135) {
    const subpart = PART_135.find(([last]) => section <= last)?.[1];
    return subpart && `chapter-I/subchapter-G/part-135/subpart-${subpart}`;
  }
  if (part === 91 && section <= 199) return `chapter-I/subchapter-F/part-91/subpart-${section < 100 ? "A" : "B"}`;
  if (part === 61 && section <= 60) return "chapter-I/subchapter-D/part-61/subpart-A";
  return undefined;
}

/** The address of a cited rule such as "§135.293(a)" or "AIM 7-1-27". Undefined when the citation is not one of these. */
export function citeUrl(cite: string): string | undefined {
  const aim = /^AIM (\d+)-(\d+)-(\d+)$/.exec(cite);
  if (aim) return `https://www.faa.gov/air_traffic/publications/atpubs/aim_html/chap${aim[1]}_section_${aim[2]}.html#${aim[1]}-${aim[2]}-${aim[3]}`;
  const m = /^§(\d+)\.(\d+)((?:\([a-z0-9]+\))*)$/i.exec(cite);
  if (!m) return undefined;
  const [, part, section, paragraph] = m;
  const at = folder(Number(part), Number(section));
  return at && `https://www.ecfr.gov/current/title-14/${at}/section-${part}.${section}${paragraph ? `#p-${part}.${section}${paragraph}` : ""}`;
}
