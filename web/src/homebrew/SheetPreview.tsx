import { useState, useEffect, useMemo } from "react";
import type { Entry } from "../data/types";
import { POWER_REF_CATEGORIES } from "../lib/homebrewSchema";
import { ClassFeatureBlock } from "../sheet/CharacterSheet";
import { loadCategory } from "../data/loaders";
import EntryCard from "../sheet/EntryCard";
import { WikiBody } from "../sheet/WikiBody";
import { splitThemeSections, type ThemeSection } from "../sheet/theme";

type Props = { entry: Entry; lookup: (id:string)=>Entry|undefined };

export function hasSheetPreview(e:Entry) {
  return e.category==="creature" || e.category==="ritual" || e.category==="item-set" ||
    (POWER_REF_CATEGORIES.has(e.category) && (e.bodyFormat==="wiki" || /^!+ /m.test(e.sourceText)));
}

function ClassPreview({entry,lookup}:Props) {
  const [detail,setDetail]=useState(true);
  const [choices,setChoices]=useState<Record<string,string|string[]>>({});
  const [panelIds]=useState(()=>new Set<string>());
  const [data,setData]=useState<Entry[][]>([]);
  useEffect(()=>{
    let active=true;
    Promise.all(["class","magic-school","domain","ritual","creature","feat","pact","vice","virtue"].map(loadCategory))
      .then(rows=>{if(active)setData(rows);}).catch(console.error);
    return ()=>{active=false;};
  },[]);
  const refs=useMemo(()=>new Map(data.flat().map(e=>[e.id,e])),[data]);
  const [classes=[],magicSchools=[],domains=[]]=data;
  return <>
    <div className="hb-md-tools">
      <button type="button" className="mode-chip" onClick={()=>setDetail(!detail)}>{detail?"简洁":"详细"}</button>
      <span className="hint">30 级预览 · 选择不会写入角色</span>
    </div>
    <ClassFeatureBlock entry={{...entry,fields:entry.fields??{}}} detail={detail} level={30}
      classes={classes} magicSchools={magicSchools} domains={domains}
      lookup={id=>lookup(id)??refs.get(id)}
      choices={choices} onChoose={(key,value)=>setChoices(prev=>({...prev,[key]:value}))}
      panelIds={panelIds} onAddPowers={()=>{}}/>
  </>;
}

// 使用角色页已有的 Wiki 渲染与条目卡。预览的选择仅在组件内存活。
export default function SheetPreview({entry,lookup}:Props) {
  if(entry.category==="class") return <ClassPreview key={entry.id} entry={entry} lookup={lookup}/>;
  const cat=entry.category;
  if(cat==="ritual" || cat==="creature") return <EntryCard entry={entry} lookup={lookup}/>;
  const src=entry.sourceText??"";
  const render=(s:string)=>s.split(/(\{\{[^{}\n]+\}\})/g).map((part,i)=>{
    const id=part.startsWith("{{")?part.slice(2,-2).trim():"";
    const target=id && !id.startsWith("!!") && lookup(id);
    return target?<EntryCard key={i} entry={target} lookup={lookup}/>:
      <WikiBody key={i} body={part} fields={{...entry.fields,title:entry.id}} lookup={lookup}
        pop={e=><EntryCard entry={e} lookup={lookup}/>}/>;
  });
  const fold=(title:string,body:string,key:string)=><details className="lore-fold" key={key}>
    <summary>{title}</summary><div className="class-features">{render(body)}</div>
  </details>;
  const section=(s:ThemeSection,key:string):React.ReactNode=>{
    const body=s.body.trim();
    return <div key={key} className="class-features">
      {s.title && <h4 className="pf-entry-title">{s.title}</h4>}
      {render(body)}
      {s.subs.map((child,i)=>section(child,key+"-"+i))}
    </div>;
  };
  const clean=(s:string)=>s.replace(/^@@(?:\.\w+)?[ \t]*\r?$|^---+\s*$/gm,"").trim();
  const parts=src.split(/(@@\.classTrait\s+"""[\s\S]*?"""|<div(?: class="sidebar")?>\s*!!![ \t]+[^<]*?<\/div>|<div class="sidebar">[\s\S]*?<\/div>)/g);
  return <div className="class-detail">
    <div className="pf-entry-title">{entry.name} {entry.nameEn}</div>
    {entry.prerequisite && !src.includes("前提条件") && <p>前提条件　{entry.prerequisite}</p>}
    {parts.map((part,i)=>{
      if(part.startsWith("<div") && /!!!\s/.test(part) && part.endsWith("</div>")){
        const inner=clean(part.replace(/^<div[^>]*>|<\/div>$/g,""));
        if(part.startsWith("<div>"))return <div key={i}>
          <span className="hint">未标记为侧栏，角色卡可能无法独立折叠。</span>{render(inner)}
        </div>;
        return inner.split(/^(?=!!! )/m).map((block,j)=>{
          const [title,...lines]=block.split("\n");
          return fold(title.replace(/^!!! /,""),lines.join("\n"),i+"-"+j);
        });
      }
      const body=clean(part);
      if(!body)return null;
      const sections=splitThemeSections(body.replace(/^! (.+)$/gm,"!! $1"));
      return <div key={i}>{sections.map((s,j)=>section(s,i+"-"+j))}</div>;
    })}
  </div>;
}
