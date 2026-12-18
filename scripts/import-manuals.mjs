// node scripts/import-manuals.mjs PHB1.chm DMG1.md [7z]
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { load } from "cheerio";

const [, , phb, dmg, unzip = "7z"] = process.argv;
const numerals = "一二三四五六七八九十";
function save(id, chapters) {
  const rows = chapters.flatMap(c => c.pages);
  const data = JSON.stringify(chapters);
  if (!rows.length || rows.some(r => !r.text || !r.title) || /!\[|_page_\d+|<img|data:image|�/i.test(data)) throw Error(id + " invalid text");
  console.log(id, rows.length, Buffer.byteLength(data), chapters.map(c => c.pages.length));
  writeFileSync(new URL("../web/src/data/" + id + ".json", import.meta.url), data + "\n");
}
function clean(s) {
  return s.replace(/\u00a0/g," ").replace(/[ \t　]+/g," ").trim();
}
const names = ["如何游戏","创造人物","种族","职业","技能","专长","装备","冒险","战斗","仪式"];
const chapters = names.map((name,i) => ({title:"第"+numerals[i]+"章："+name,pages:[]}));
const html = new TextDecoder("gbk").decode(execFileSync(unzip, ["x","-so",phb,"4e_phb/*.html"], {maxBuffer: 32e6}));
let chapter;
for (const doc of html.split(/<html>/i)) {
  if (!doc.trim()) continue;
  const $ = load(doc);
  let title = clean($("title").first().text());
  if (!$(".BookChaperTitle").length) {
    if (names.includes(title)) chapter = chapters[names.indexOf(title)];
    if (title !== "种族") continue;
    title = "种族特性";
    $(".BookTitle").remove();
  }
  if (!chapter || ["种族","职业"].includes(names[chapters.indexOf(chapter)]) && !["种族特性","职业介绍","阅读威能"].includes(title)) continue;
  if (["角色表","专长描述","仪式描述","角色扮演"].includes(title) || title==="魔法用品" && doc.length>20000) continue;
  $("script,style,img,object,iframe,.BookChaperTitle").remove();
  $("br,hr").replaceWith("\n");
  $("li").each((_,el)=>$(el).prepend("\n• ").append("\n"));
  $("h1,h2,h3,h4,h5,h6").each((_,el)=>$(el).prepend("\n## ").append("\n"));
  $("div,p,ul,ol,caption,dd,dt").each((_,el)=>$(el).prepend("\n").append("\n"));
  for (const el of $("table").toArray().reverse()) {
    const rows = $(el).find("tr").toArray().map(row => $(row).children("td,th").toArray().map(cell => $(cell).text().trim()));
    const table = rows.some(r=>r.length>1);
    $(el).replaceWith($("<div>").text("\n"+rows.map(r=>table ? "|"+r.map(c=>clean(c.replace(/\s+/g," "))).join("|")+"|" : r.join(" ")).join("\n")+"\n"));
  }
  const text = $("body").text().split(/\r?\n/).map(clean).filter(Boolean).join("\n");
  chapter.pages.push({title,text:text.replace(/^(## [^|\n]+)\|/gm,"$1 ")});
}
save("phb1", chapters.filter(c=>c.pages.length));

// Mark the beginning of a relevant section by title. A minus sign ends capture.
const plan = [
  ["如何成为一名地下城主","团规"],
  ["带团","游戏模式 -叙事 分配信息 仪式 即兴发挥 -灵感资源 调整 -问题玩家"],
  ["战斗遭遇","战斗基础 投先攻 运作战斗 遭遇之后 附加规则 掩蔽 强制移动与地形 水下战斗 骑乘战斗 飞行 疾病 毒药"],
  ["创建遭遇","怪物职能 遭遇组件 确定XP奖励 遭遇模板 地形特征 地形与职能 地下城装饰 户外地形 光源 视觉与特殊感官 奇幻地形范例"],
  ["非战斗遭遇","技能挑战 设计技能挑战 运作一次技能挑战 干涉某次技能挑战 -技能挑战范例 解谜 设计一个谜题 -密码 作为技能挑战的谜题 陷阱与险境 使用陷阱与险境 陷阱与险境范例"],
  ["冒险","任务 设计任务 搭配遭遇 -冒险设定 角色配置"],
  ["奖励","经验值 任务 里程碑 财宝 分派财宝 玩家数以及财宝列表"],
  ["战役","开始一场战役 -带团进行一场战役 游戏的各个级别"],
  ["世界","传送法阵 天气 环境威胁 饥饿、干渴和窒息 -诸位面 神器 -矮人王圣斧 语言"],
  ["城主的工具箱","自定怪物 模板 功能性模板 职业模板 创建怪物 创建NPC 自定规则 随机地下城 随机遭遇 无城主游戏"],
  ["瀑上镇",""]
];
const source = readFileSync(dmg,"utf8").replace(/\r/g,"").replace(/!\[[^\]]*\]\([^)]*\)/g,"").replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").replace(/\*\*/g,"");
const starts = plan.map(([name])=>source.indexOf("\n# "+name+"\n"));
if (starts.some((n,i)=>n<0 || i && n<=starts[i-1])) throw Error("DMG chapter mismatch");
const book = plan.slice(0,-1).map(([name,scope],i)=>{
  const pages = [];
  const cuts = new Set(scope.split(" "));
  let page;
  for (const raw of source.slice(starts[i],starts[i+1]).split("\n")) {
    const line = clean(raw);
    if (!line || /^\|[-: |]+\|$/.test(line)) continue;
    const heading = line.match(/^#+ (.+)$/)?.[1];
    if (heading && cuts.has(heading) && !pages.some(p=>p.title===heading)) {
      page = {title:heading,text:""};
      pages.push(page);
    } else if (heading && cuts.has("-"+heading)) page = null;
    else if (page && heading!==page.title) page.text += (page.text ? "\n" : "") + (heading ? "## "+heading : line);
  }
  if (name === "世界") pages[0].text = pages[0].text.split("\n在D&D的魔法世界中")[0];
  if (!pages.length) throw Error(name);
  return {title:"第"+numerals[i]+"章："+name,pages};
});
save("dmg1",book);
