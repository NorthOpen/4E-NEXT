import type { ReactNode } from "react";
import type { RuleEntry, RulesPayload } from "./types";

export type Book = "万律书" | "玩家手册1" | "城主手册1";
export async function loadManual(book: Book): Promise<RulesPayload> {
  const source = book === "玩家手册1" ? (await import("../data/phb1.json")).default
    : (await import("../data/dmg1.json")).default;
  const entries: RuleEntry[] = [];
  const chapters = source.map(({title, pages}, order) => ({
    title, order, intro: "",
    sections: pages.map(page => {
      const id = book + "-" + entries.length;
      entries.push({ ...page, id, chapter: title, section: page.title, order: entries.length,
        kind: "rule", tags: [], fields: {}, links: [], transclusions: [], headings: [] });
      return { title: page.title, entries: [id] };
    })
  }));
  return { chapters, entries, schemaVersion: 1, source: book, generatedAt: "", total: entries.length };
}

export function manualBody(text: string) {
  const result: ReactNode[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (lines[i]?.startsWith("|")) {
        rows.push(lines[i++].replace(/^\||\|$/g, "").split("|").map(cell => cell.trim()));
      }
      i--;
      result.push(<div className="manual-table" key={i}><table><tbody>
        {rows.map((row,r) => <tr key={r}>{row.map((cell,c) => <td key={c}>{cell}</td>)}</tr>)}
      </tbody></table></div>);
    } else if (line.startsWith("## ")) result.push(<h4 key={i}>{line.slice(3)}</h4>);
    else result.push(<p key={i}>{line}</p>);
  }
  return result;
}
