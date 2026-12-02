// 速览页「备注」分区：把共用的备注胶囊（components/NoteChips）放进本页的通栏分区。
// 数据与人物页共用一份（Character.glanceNotes）：换页 / 导出 / 同步都是同一份，
// 在哪一页写下的备注，另一页立刻能看到、也能接着改。
import type { Dispatch, SetStateAction } from "react";
import type { Character } from "../sheet/character";
import NoteChips from "../components/NoteChips";
import { GlanceZone } from "./ui";

interface Props {
  char: Character;
  setChar: Dispatch<SetStateAction<Character>>;
}

export default function GlanceNote({ char, setChar }: Props) {
  return (
    <GlanceZone label="备注" className="z-note">
      <NoteChips char={char} setChar={setChar} />
    </GlanceZone>
  );
}
