"use client";

import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { toApiError, useApi } from "@/lib/use-api";
import { Button, Card, ErrorText, Input, Select } from "@/components/ui";
import { upload } from "./upload";

interface Exam { id: string; title: string }
interface Q { id: string; positionInExam: number | null; stemHtml: string; explanationImageKey: string | null; explanationAudioKey: string | null; explanationVideoUrl: string | null }

const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

/** Picture, voice and video parts of a question's explanation (reference §5.4). */
export function ExplanationMediaAdmin() {
  const exams = useApi<Exam[]>("/admin/exams");
  const [examId, setExamId] = useState("");
  const list = useApi<{ items: Q[] }>(examId ? `/admin/questions?examId=${examId}&pageSize=100` : null);
  const [q, setQ] = useState<Q | null>(null);
  const [video, setVideo] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const done = async (p: Promise<unknown>, text: string) => {
    try {
      await p;
      setError(null);
      setMsg(text);
      list.reload();
      if (q) setQ(await api<Q>(`/admin/questions/${q.id}`));
    } catch (e) {
      setError(toApiError(e).message);
    }
  };
  const send = (part: "image" | "audio") => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void done(upload(`/admin/questions/${q!.id}/explanation/${part}`, new FormData(e.currentTarget)), "بارگذاری شد");
  };
  const remove = (part: "image" | "audio" | "video") => void done(api(`/admin/questions/${q!.id}/explanation/${part}`, { method: "DELETE" }), "حذف شد");

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">تصویر، صوت و ویدیوی پاسخ تشریحی</h2>
      <Select label="آزمون" value={examId} onChange={(e) => { setExamId(e.target.value); setQ(null); }}>
        <option value="">انتخاب کنید</option>
        {(exams.data ?? []).map((x) => (
          <option key={x.id} value={x.id}>{x.title}</option>
        ))}
      </Select>
      {list.data && (
        <Select label="سؤال" value={q?.id ?? ""} onChange={(e) => setQ(list.data!.items.find((x) => x.id === e.target.value) ?? null)}>
          <option value="">انتخاب کنید</option>
          {list.data.items.map((x) => (
            <option key={x.id} value={x.id}>{`${x.positionInExam ?? "-"}. ${plain(x.stemHtml)}`}</option>
          ))}
        </Select>
      )}
      {q && (
        <div className="space-y-2 text-sm">
          <form onSubmit={send("image")} className="flex flex-wrap items-center gap-2">
            <span>تصویر: {q.explanationImageKey ? "دارد" : "ندارد"}</span>
            <input type="file" name="file" accept=".jpg,.jpeg,.png,.webp" required />
            <Button type="submit">بارگذاری</Button>
            {q.explanationImageKey && <button type="button" className="text-danger" onClick={() => remove("image")}>حذف</button>}
          </form>
          <form onSubmit={send("audio")} className="flex flex-wrap items-center gap-2">
            <span>صوت (ویس تدریس): {q.explanationAudioKey ? "دارد" : "ندارد"}</span>
            <input type="file" name="file" accept=".mp3,.m4a,.ogg" required />
            <Button type="submit">بارگذاری</Button>
            {q.explanationAudioKey && <button type="button" className="text-danger" onClick={() => remove("audio")}>حذف</button>}
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void done(api(`/admin/questions/${q.id}/explanation/video`, { method: "PUT", json: { url: video } }), "لینک ثبت شد");
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <Input label={`لینک ویدیو (https)${q.explanationVideoUrl ? " — دارد" : ""}`} dir="ltr" value={video} onChange={(e) => setVideo(e.target.value)} required className="flex-1" />
            <Button type="submit">ثبت</Button>
            {q.explanationVideoUrl && <button type="button" className="text-danger" onClick={() => remove("video")}>حذف</button>}
          </form>
        </div>
      )}
      {msg && <p className="text-sm text-brand">{msg}</p>}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
