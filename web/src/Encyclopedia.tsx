import { Tabs, PrimaryTab, FilledTonalButton, TextButton, AssistChip, ChipSet, List, ListItem } from "./components/md";
import { BookSearch } from "./components/BookControls";
import { useIsMobile } from "./lib/media";
import { useDeferredValue, useState } from "react";
import SearchView from "./SearchView";
import LearnView, { FORMULAS } from "./LearnView";
import RulesQuickSearch from "./rules/RulesQuickSearch";
import "./encyclopedia.css";

const sections = ["全部搜索", "玩家资源", "万律书", "玩家手册1", "城主手册1", "表格速查"] as const;
type Section = typeof sections[number];
const sectionIcons: Record<Section, string> = {
  全部搜索: "search", 玩家资源: "category", 万律书: "menu_book",
  玩家手册1: "person", 城主手册1: "school", 表格速查: "table",
};
const shortcuts = [
  ["玩家资源", "category", "种族、职业、专长、威能与装备"],
  ["万律书", "menu_book", "按章节浏览规则、术语与问答"],
  ["玩家手册1", "person", "创建角色、技能、战斗与仪式"],
  ["城主手册1", "school", "遭遇设计、技能挑战、奖励与怪物"],
  ["表格速查", "table", "数值公式、购点、购物与升级表"],
] as const;

export default function Encyclopedia({ layout }: { layout: "single" | "double" }) {
  const mobile = useIsMobile();
  const [section, select] = useState<Section>("全部搜索");
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query.trim());
  const matches = (text: string) => text.toLowerCase().includes(term.toLowerCase());
  const formulas = FORMULAS.flatMap(f => f.rows.filter(row => matches([f.title, ...row].join(" "))));
  const tables = ["行动点", "22buy 购点法", "标准等级购物表", "升级信息"].filter(matches);

  return <div className="encyclopedia">
    {mobile ? <nav className="book-nav" aria-label="百科目录">
      {sections.map(name => {
        const Button = name === section ? FilledTonalButton : TextButton;
        return <Button key={name} aria-current={section === name ? "page" : undefined} onClick={() => select(name)}>
          <span slot="icon" className="material-symbols-outlined">{sectionIcons[name]}</span>{name}
        </Button>;
      })}
    </nav> : <Tabs className="book-tabs" aria-label="百科目录" activeTabIndex={sections.indexOf(section)}
      onChange={event => {
        const name = sections[(event.target as HTMLElement & { activeTabIndex: number }).activeTabIndex];
        if (name) select(name);
      }}>
      {sections.map(name => <PrimaryTab key={name} inlineIcon>
        <span slot="icon" className="material-symbols-outlined">{sectionIcons[name]}</span>{name}
      </PrimaryTab>)}
    </Tabs>}
    {section === "全部搜索" && <div className={term ? "book-results" : "book-home"}>
      <BookSearch label="搜索词条、规则、公式或表名" value={query} change={setQuery} />
      {!term ? <>
        <section>
          <h2>常用查询</h2>
          <ChipSet aria-label="常用查询">
            {["冲锋", "借机攻击", "战斗优势", "火球术", "矮人", "先攻"].map(word =>
              <AssistChip key={word} label={word} onClick={() => setQuery(word)} />)}
          </ChipSet>
        </section>
        <section>
          <h2>浏览资料</h2>
          <List className="book-shortcuts">
            {shortcuts.map(([title, icon, hint]) => <ListItem type="button" key={title} onClick={() => select(title)}>
              <span slot="start" className="material-symbols-outlined">{icon}</span>
              {title}<span slot="supporting-text">{hint}</span>
              <span slot="end" className="material-symbols-outlined">chevron_right</span>
            </ListItem>)}
          </List>
        </section>
      </> : <>
        {(formulas.length > 0 || tables.length > 0) && <section className="block">
          <TextButton onClick={() => select("表格速查")}>查看表格速查 →</TextButton>
          {formulas.map(([key,value]) => <p key={key}><b>{key}</b>　{value}</p>)}
          {tables.join(" · ")}
        </section>}
        <div className="book-columns">
          <section><h3 className="block-title">玩家资源</h3><SearchView sharedQuery={term} /></section>
          {(["万律书", "玩家手册1", "城主手册1"] as const).map(book =>
            <section key={book}><h3 className="block-title">{book}</h3><RulesQuickSearch book={book} sharedQuery={term} /></section>)}
        </div>
      </>}
    </div>}
    {section === "玩家资源" && <SearchView />}
    {(section === "万律书" || section === "玩家手册1" || section === "城主手册1") && <RulesQuickSearch key={section} book={section} />}
    {section === "表格速查" && <LearnView layout={layout} />}

  </div>;
}
