import type { RawTiddler } from "../schema/raw.js";

// Open Grave: Secrets of the Undead, pp. 49–50. 中文规则摘要，非原书译文。
type Ritual = [string, number, string, string, string, number, number, string, string, string, string?];
const rituals: Ritual[] = [
  ["显尸之光 Corpse Light", 2, "预言", "10分钟", "1小时", 25, 100, "神秘或宗教",
    "冷焰照出潜伏的亡者。", "指定物品发出如提灯的无热绿光。光内及进入光区的等级≤检定结果−10的不死生物泛起无害绿焰，变形、幻术也无法遮掩。隐形者暴露所在方格，仍有全隐蔽。"],
  ["临终视界 Last Sight Vision", 2, "预言", "10分钟", "至少2轮", 25, 100, "神秘或宗教",
    "亡者的最后一幕在眼前重现。", "面对头骨或有头尸体，以死者视听重历临终时刻。升级后才能对同一遗骸再次施展。", "回溯时长|≤19:2轮|20–29:4轮|30–39:6轮|≥40:10轮"],
  ["不死结界 Undead Ward", 3, "防护", "30分钟", "直到破坏", 35, 130, "神秘",
    "刻痕亮起，亡者止步。", "刻闭环（每内部格1分钟）或线（每2格1分钟）。等级低于检定结果−10的不死生物不能穿越、隔界影响生物或影响结界。其他不死生物穿越时受等于检定结果的光耀伤害并破界。能穿越者可用标准动作涂抹刻痕破界。"],
  ["骷髅岗哨 Skull Watch", 4, "防护", "10分钟", "4小时", 80, 175, "神秘（无需检定）",
    "空眼窝中闪过微光。", "头骨用你的察觉调整值+5警戒，无听嗅觉，忽略你、指定个体及按外貌、类型、种族或明显装备划分的豁免群体。发现入侵时向1英里内的你传递心灵警报。标准动作借其视野，自身目盲，自由动作退出。移动无碍，毁坏静默终止。"],
  ["墓视术 Gravesight", 8, "探知", "30分钟", "24小时", 250, 680, "神秘",
    "借亡者之眼遥望远方。", "施法全程让活动的不死目标留在5格内。标准动作借其感官，使用自己的察觉调整值，自身盲聋，自由动作结束。目标被毁即终止。目标视作探知传感器，进入[[禁制术 Forbiddance]]等强力防护区时无法传回感知。", "感知距离|≤19:1英里|20–29:3英里|30–39:6英里|≥40:10英里"],
  ["尸体传送门 Corpse Gate", 14, "旅行", "1小时", "特殊", 800, 4200, "神秘",
    "一截指骨指明归途。", "持至少指尖大小的目标遗体碎片，仿照[[连接传送门 Linked Portal]]通往尸体所在地，完成时消耗碎片。目标非普通尸体（包括活物、活动尸体、不死生物）或跨位面则失败且不耗任何材料。", "开启时长|≤19:1轮|20–39:3轮|≥40:5轮"],
];

export function additionalRituals(raw: RawTiddler[]): RawTiddler[] {
  const existing = new Set(raw.map(t => t.title));
  const names = new Set(raw.filter(t => t.tags.includes("仪式")).map(t => t.title.replace(/[^a-z]/gi, "").toLowerCase()));
  return rituals.filter(([title]) => !existing.has(title) && !names.has(title.replace(/[^a-z]/gi, "").toLowerCase()))
    .map(([title, level, category, time, duration, cost, price, skill, flavor, effect, table]) => {
      const [label, ...rows] = table?.split("|") ?? [];
      const info = ["等级：{{!!ritual-level}}", "材料花费：" + cost + "gp", "类别：{{!!ritual-catagory}}",
        "市场价格：" + price + "gp", "时间：" + time, "关键技能：{{!!key-skill}}", "持续时间：" + duration];
      const text = ["<div class=ritual>", "! {{!!title}} ^^{{!!source}}^^", "//" + flavor + "//", "<div class=ritualinfo>",
        ...info.map(v => "<span>''" + v.replace("：", "：''") + "</span>"), "</div>", "@@.indent", effect, "@@",
        ...(label ? ['<table class="dndTable">', '<tr class="header"><td>检定结果</td><td>' + label + "</td></tr>",
          ...rows.map(v => "<tr><td>" + v.replace(":", "</td><td>") + "</td></tr>"), "</table>"] : []), "</div>"].join("\n");
      return { title, tags: ["仪式"], type: "text/vnd.tiddlywiki", text, isSystem: false, isShadow: false,
        fields: { source: "Open Grave 49–50", "ritual-level": String(level), "ritual-catagory": category, "key-skill": skill } };
    });
}
