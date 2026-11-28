"use client";

import React, { useMemo, useRef, useState } from "react";
import { BookOpen, UploadCloud, Search, FileText, Plus, Trash2 } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Input, Select, Textarea } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { formatRelativeTime } from "@/lib/utils";
import type { KnowledgeDoc } from "@/lib/types";

/** Categories shown in the filter (server may return any of these). */
const FILTER_CATEGORIES: KnowledgeDoc["category"][] = [
  "Coding Standards",
  "Architecture",
  "Project Memory",
  "Runbooks",
  "Brand & UX",
];

/** Categories the server persists distinctly (others are stored as Runbooks / SOP). */
const UPLOAD_CATEGORIES: KnowledgeDoc["category"][] = ["Coding Standards", "Project Memory", "Runbooks"];

/** Server limit from POST /api/knowledge (content max length). */
const MAX_CONTENT_CHARS = 50_000;
const TEXT_EXTENSIONS = [".md", ".markdown", ".txt", ".json", ".yaml", ".yml", ".csv", ".ts", ".tsx", ".js", ".py", ".sql", ".html", ".css", ".xml", ".toml", ".ini", ".env.example"];
const ACCEPT_ATTR = TEXT_EXTENSIONS.join(",");

function isTextFile(file: File): boolean {
  const name = file.name.toLowerCase();
  if (file.type.startsWith("text/") || file.type === "application/json" || file.type.endsWith("+json") || file.type.includes("yaml")) return true;
  return TEXT_EXTENSIONS.some((ext) => name.endsWith(ext));
}

export default function KnowledgeBasePage() {
  const docs = useWorkspaceStore((s) => s.knowledgeDocs);
  const addKnowledgeDoc = useWorkspaceStore((s) => s.addKnowledgeDoc);
  const deleteKnowledgeDoc = useWorkspaceStore((s) => s.deleteKnowledgeDoc);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<KnowledgeDoc["category"]>("Coding Standards");
  const [content, setContent] = useState("");
  const [sourceFileName, setSourceFileName] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((d) => {
      if (catFilter !== "all" && d.category !== catFilter) return false;
      if (q && !`${d.title} ${d.summary} ${d.content}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [docs, search, catFilter]);

  const activeDoc = docs.find((d) => d.id === selectedId) ?? filtered[0];

  const resetForm = () => {
    setTitle("");
    setContent("");
    setSourceFileName(null);
  };

  const loadFile = async (file: File) => {
    if (!isTextFile(file)) {
      pushToast({
        title: "Unsupported file type",
        description: `${file.name} is not a text file. Upload Markdown, plain text, JSON/YAML or source files (PDF/DOCX extraction is not supported).`,
        variant: "destructive",
      });
      return;
    }
    const text = await file.text();
    if (!text.trim()) {
      pushToast({ title: "File is empty", description: file.name, variant: "warning" });
      return;
    }
    if (text.length > MAX_CONTENT_CHARS) {
      pushToast({
        title: "File too large",
        description: `${file.name} has ${text.length.toLocaleString()} characters; the limit is ${MAX_CONTENT_CHARS.toLocaleString()}.`,
        variant: "destructive",
      });
      return;
    }
    setTitle((prev) => prev || file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 200));
    setContent(text);
    setSourceFileName(file.name);
    setUploadOpen(true);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    const ok = await addKnowledgeDoc({
      title: title.trim(),
      category,
      summary: content.trim().slice(0, 120),
      content: content.trim(),
    });
    setSaving(false);
    if (ok) {
      resetForm();
      setUploadOpen(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Knowledge Base</h1>
          <p className="text-xs text-muted-foreground">
            Shared coding standards, runbooks, and project memory indexed for your agents.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            resetForm();
            setUploadOpen(true);
          }}
        >
          <Plus className="h-4 w-4" /> New Document
        </Button>
      </div>

      {/* Drag & Drop Upload (reads the file in the browser and POSTs its text to /api/knowledge) */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        className={`flex w-full cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-6 text-center transition-colors ${
          dragOver ? "border-primary bg-primary/[0.04]" : "border-border bg-card/60 hover:border-primary/50 hover:bg-primary/[0.02]"
        }`}
      >
        <UploadCloud className="h-7 w-7 text-primary" />
        <p className="mt-2 text-xs font-semibold">Drop a Markdown, text, JSON/YAML or source file here — or click to choose</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Up to {MAX_CONTENT_CHARS.toLocaleString()} characters. You can review the text before it is saved and embedded.
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT_ATTR}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void loadFile(file);
            e.target.value = "";
          }}
        />
      </div>

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search documents, rules, or architecture notes..."
            className="pl-9"
          />
        </div>
        <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Filter by category">
          <option value="all">All Categories</option>
          {FILTER_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>

      {docs.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="h-5 w-5" />}
          title="No documents yet"
          description="Upload your coding standards, runbooks or project notes so agents can retrieve them during tasks."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="space-y-2.5">
            {filtered.length === 0 && (
              <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                No documents match your filters.
              </p>
            )}
            {filtered.map((doc) => {
              const selected = activeDoc?.id === doc.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedId(doc.id)}
                  className={`w-full rounded-xl border p-3.5 text-left transition-all ${
                    selected ? "border-primary bg-primary/[0.05] shadow-sm" : "border-border bg-card hover:border-primary/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline">{doc.category}</Badge>
                    <span className="text-[10px] text-muted-foreground">{doc.sizeKb} KB</span>
                  </div>
                  <p className="mt-1.5 text-xs font-bold">{doc.title}</p>
                  <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{doc.summary}</p>
                  <p className="mt-2 text-[10px] text-muted-foreground">Updated {formatRelativeTime(doc.updatedAt)}</p>
                </button>
              );
            })}
          </div>

          <Card className="lg:col-span-2">
            {activeDoc ? (
              <>
                <CardHeader className="border-b border-border">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default">{activeDoc.category}</Badge>
                      <span className="text-xs text-muted-foreground">
                        By {activeDoc.author} · {activeDoc.sizeKb} KB · {formatRelativeTime(activeDoc.updatedAt)}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs text-muted-foreground hover:text-destructive"
                      onClick={() => void deleteKnowledgeDoc(activeDoc.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </Button>
                  </div>
                  <CardTitle className="mt-2 text-lg flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-primary" /> {activeDoc.title}
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-5 space-y-4">
                  <pre className="whitespace-pre-wrap rounded-xl border border-border bg-muted/40 p-4 font-sans text-xs leading-relaxed">
                    {activeDoc.content}
                  </pre>
                </CardContent>
              </>
            ) : (
              <CardContent className="p-10 text-center text-xs text-muted-foreground">
                <FileText className="mx-auto h-6 w-6 mb-2" />
                Select a document to preview its contents.
              </CardContent>
            )}
          </Card>
        </div>
      )}

      <Dialog open={uploadOpen} onClose={() => setUploadOpen(false)} title="Add Knowledge Base Document">
        <form onSubmit={handleUpload} className="space-y-3.5">
          {sourceFileName && (
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
              Loaded from <span className="font-mono">{sourceFileName}</span> ({content.length.toLocaleString()} characters)
            </p>
          )}
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="kb-title">
              Document Title
            </label>
            <Input
              id="kb-title"
              required
              maxLength={200}
              placeholder="e.g. API Pagination & Error Handling Standard"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="kb-cat">
              Category
            </label>
            <Select
              id="kb-cat"
              className="w-full"
              value={category}
              onChange={(e) => setCategory(e.target.value as KnowledgeDoc["category"])}
            >
              {UPLOAD_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="kb-body">
              Content / Rules
            </label>
            <Textarea
              id="kb-body"
              required
              maxLength={MAX_CONTENT_CHARS}
              placeholder="Paste markdown, standards, or runbook steps..."
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="min-h-[180px]"
            />
            <p className="text-right text-[10px] text-muted-foreground">
              {content.length.toLocaleString()} / {MAX_CONTENT_CHARS.toLocaleString()}
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save & Index"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
