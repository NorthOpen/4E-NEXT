import type { Entry } from "../data/types";
import { ritualParts } from "../lib/ritual";

const rows = { time:"时间", cost:"材料花费", marketPrice:"市场价格", ritualLevel:"等级", ritualCategory:"类别", keySkill:"关键技能" };
const wikiHeader = /<div class=["']?ritualinfo["']?>/i;

// Wiki 仪式有额外的持续时间、特殊要求等行，保留原头部及效果表格。
export function editRitual(original:Entry|undefined, built:Entry, before:Record<string,string>, form:Record<string,string>) {
  if (!wikiHeader.test(built.sourceText)) return built;
  const fields = {...original?.fields,...built.fields};
  let sourceText = built.sourceText;
  for (const [key,label] of Object.entries(rows)) {
    if (form[key]===before[key]) continue;
    const value = (form[key]??"").trim();
    const field = ({ritualLevel:"ritual-level",ritualCategory:"ritual-catagory",keySkill:"key-skill"} as Record<string,string>)[key];
    if (field) fields[field]=value;
    const pattern = new RegExp("(''"+label+"：''|<span class=[\"']?bold[\"']?>"+label+"：</span>)([^<\\n]*)");
    const escaped = value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    if (pattern.test(sourceText)) {
      sourceText=sourceText.replace(pattern,(_,prefix:string,old:string)=>
        prefix+(field && old.trim()==="{{!!"+field+"}}"?old:escaped));
    } else if (value && !ritualParts({sourceText,fields}).data.some(r=>r.label===label)) {
      sourceText=sourceText.replace(wikiHeader,head=>head+"\n<span>''"+label+"：''"+escaped+"</span>");
    }
  }
  const details=original && original.details===original.sourceText ? sourceText : original?.details;
  return {...original,...built,fields,sourceText,details,wiki:original?.wiki??built.wiki};
}
