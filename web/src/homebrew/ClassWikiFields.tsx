import { classFeaturesHtml, parseClassFeatureOptions, parseFeatureSections, splitClassLore } from "../lib/wikirender";
import type { Entry } from "../data/types";

type Form = Record<string, string>;
export function isClassWiki(form: Form) {
  return form.category === "class" && (form.bodyFormat === "wiki" || /@@\.classTrait|^! .*职业特性/m.test(form.sourceText ?? ""));
}

// 导入职业只回写改动过的字段，避免覆盖手写卡头、宏及不在表单中的数据。
export function mergeClassEdit(entry: Entry, built: Entry, before: Form, form: Form): Entry {
  const result = { ...entry, fields: { ...entry.fields } };
  for (const key of Object.keys(form)) {
    if (form[key] === before[key] || key.startsWith("__") || key === "levelSections") continue;
    const data = result as Record<string, unknown>;
    const value = (built as Record<string, unknown>)[key];
    if (value === undefined) delete data[key];
    else data[key] = value;
    if (key in built.fields || key in result.fields) {
      if (built.fields[key] !== undefined) result.fields[key] = built.fields[key];
      else if (typeof value === "string") result.fields[key] = value;
      else delete result.fields[key];
    }
  }
  if (form.sourceText !== before.sourceText) {
    result.sourceText = form.sourceText;
    result.bodyFormat = "wiki";
    if (entry.details === entry.sourceText) result.details = result.sourceText;
    if (entry.wiki) {
      const body = result.sourceText;
      result.wiki = { ...entry.wiki,
        headings: Array.from(body.matchAll(/^!+\s+(.+)$/gm), m => m[1].trim()),
        links: Array.from(body.matchAll(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g), m =>
          ({target:m[1].trim(), ...(m[2] ? {alias:m[2]} : {})})),
        transclusions: Array.from(body.matchAll(/\{\{([^{}]+)\}\}/g), m => m[1].trim()).filter(t=>!t.startsWith("!!")),
      };
    }
  }
  return result;
}

const sidebar = /<div(?: class="sidebar")?>\s*!!![ \t]+([^\r\n]+)\r?\n(?:(?!<div\b)[\s\S])*?<\/div>/g;

// 仅修复带三级标题的独立容器。最后一个特性后的公共规则需要一级标题分隔。
export function restoreSidebars(text: string) {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  return text.replace(sidebar, (block:string, _title:string, start:number) => {
    const prefix = text.slice(0,start);
    const last = [...prefix.matchAll(/^! (.+)$/gm)].pop();
    const tail = text.slice(start+block.length);
    const separate = last?.[1].includes("职业特性") && /(?:^|\n)---\s*$/.test(prefix) &&
      /^\s*(?:---\s*)?(?:! |$)/.test(tail);
    return (separate ? "! 公共规则"+nl : "") + block.replace(/^<div>/,'<div class="sidebar">');
  });
}

export default function ClassWikiFields({text, change}:{text:string;change:(value:string)=>void}) {
  const fixed = restoreSidebars(text);
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lore = splitClassLore(text);
  const features = parseFeatureSections(classFeaturesHtml(text) ?? "").sections;
  const blocks = [...text.matchAll(sidebar)];
  const headings = [...text.matchAll(/^(!{1,2})[ \t]+([^\r\n]+)\r?\n/gm)];
  const trait = /@@\.classTrait\s+"""([\s\S]*?)"""/.exec(text);
  const edit = (title:string, start:number, end:number, rows=4) => (
    <label className="hb-field hb-field-full">
      <span className="hb-label">{title}</span>
      <textarea className="hb-textarea" rows={rows} value={text.slice(start,end)}
        onChange={e=>change(text.slice(0,start)+e.target.value.replace(/\n/g,nl)+text.slice(end))}/>
    </label>
  );
  const paragraph = (title:string,start:number,end:number) => {
    const part = text.slice(start,end);
    const body = /@@\.indent[ \t]*\r?\n([\s\S]*?)\r?\n@@(?=\s|$)/.exec(part);
    if (!body) return edit(title,start,end);
    const from = start+body.index+body[0].indexOf("\n")+1;
    return edit(title,from,from+body[1].length);
  };
  const introStart = trait ? trait.index+trait[0].length : 0;
  const introEnd = Math.min(...[...blocks,...headings].map(m=>m.index!).filter(i=>i>=introStart),text.length);
  return <div className="hb-field hb-field-full" data-ed-field="levelSections">
    <span className="hint">直接编辑 Wiki 原文中的对应段落。标题、链接与标记可在下方正文中修改。</span>
    {fixed!==text && <div>
      <button type="button" className="mode-chip" onClick={()=>change(fixed)}>恢复简介与公共规则折叠</button>
      <p className="hint">将带三级标题的普通容器标记为侧栏，并分离末尾的公共规则。保存后生效。</p>
    </div>}
    {trait && [...trait[0].matchAll(/^''([^'\n]+?)：''([^\r\n]*)/gm)].map((m,i)=>{
      const from=trait.index+m.index!+m[0].length-m[2].length;
      return <div key={'trait'+i}>{edit(m[1],from,from+m[2].length,2)}</div>;
    })}
    {trait && text.slice(introStart,introEnd).includes("@@.indent") && paragraph("职业背景",introStart,introEnd)}
    {blocks.map((m,i)=><div key={'side'+i}>
      {paragraph(m[1],m.index!+m[0].indexOf(m[1])+m[1].length,m.index!+m[0].lastIndexOf("</div>"))}
    </div>)}
    {headings.map((m,i)=>{
      if(m[1]!=="!!") return null;
      const from=m.index!+m[0].length;
      const to=Math.min(headings[i+1]?.index??text.length,blocks.find(b=>b.index!>=from)?.index??text.length);
      const opts=parseClassFeatureOptions(features.find(s=>s.title===m[2].trim())?.body);
      return <div key={'feature'+i}>
        {edit(m[2],from,to-(text.slice(from,to).match(/(?:\r?\n)+$/)?.[0].length??0),6)}
        {opts.selectable && <span className="hint">选择 {opts.count??1} 项 · {opts.options.map(o=>o.label).join(" / ")}</span>}
      </div>;
    })}
    <div className="hb-md-tools">
      {["普通特性","选择型特性","公共规则"].map((kind,i)=>
        <button type="button" className="mode-chip" key={kind} onClick={()=>{
          const header=/^! [^\n]*职业特性[^\n]*\n/m.exec(text);
          const start=header ? header.index+header[0].length : text.length;
          const offset=text.slice(start).search(/^! /m);
          const at=offset<0?text.length:start+offset;
          const lines=i===2 ? ["! 公共规则",'<div class="sidebar">',"!!! 规则名称","@@.indent","","@@","</div>"]
            : [...(header?[]:["! 职业特性"]),"!! "+kind,"@@.indent",
              ...(i===1?["从下列选项中选择一个。","''选项一：''说明","''选项二：''说明"]:[""]),"@@"];
          change(text.slice(0,at)+nl+lines.join(nl)+nl+text.slice(at));
        }}>＋ {kind}</button>)}
    </div>
    <span className="hint">已识别 {features.length} 项职业特性 · {lore.map(s=>s.title).join(" / ")}</span>
  </div>;
}
