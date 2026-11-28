"use client";

import React, { useMemo, useState } from "react";
import { BookOpen, UploadCloud, Search, FileText, Plus, Trash2 } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select, Textarea } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { formatRelativeTime } from "@/lib/utils";
import type { KnowledgeDoc } from "@/lib/types";

const CATEGORIES: KnowledgeDoc["category"][] = [
  "Coding Standards",
  "Architecture",
  "Project Memory",
  "Runbooks",
  "Brand & UX",
];

export default function KnowledgeBasePage() {
  const docs = useWorkspaceStore((s) => s.knowledgeDocs);
  const departments = useWorkspaceStore((s) => s.departments);
  const addKnowledgeDoc = useWorkspaceStore((s) => s.addKnowledgeDoc);
  const deleteKnowledgeDoc = useWorkspaceStore((s) => s.deleteKnowledgeDoc);

  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string>(docs[0]?.id ?? "kb-1");
  const [uploadOpen, setUploadOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<KnowledgeDoc["category"]>("Coding Standards");
  const [deptId, setDeptId] = useState(departments[0]?.id ?? "dept-eng");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((d) => {
      if (catFilter !== "all" && d.category !== catFilter) return false;
      if (q && !`${d.title} ${d.summary} ${d.content}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [docs, search, catFilter]);

  const activeDoc = docs.find((d) => d.id === selectedId) ?? filtered[0];

  const handleUpload = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    addKnowledgeDoc({
      title: title.trim(),
      category,
      departmentId: deptId,
      summary: summary.trim() || content.trim().slice(0, 90),
      content: content.trim(),
    });
    setTitle("");
    setSummary("");
    setContent("");
    setUploadOpen(false);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Knowledge Base</h1>
          <p className="text-xs text-muted-foreground">
            Shared coding standards, architecture docs, runbooks, and project memory indexed automatically for your agents.
          </p>
        </div>
        <Button size="sm" onClick={() => setUploadOpen(true)}>
          <Plus className="h-4 w-4" /> Upload Document
        </Button>
      </div>

      {/* Mock Drag & Drop Upload Banner */}
      <button
        type="button"
        onClick={() => setUploadOpen(true)}
        className="flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-card/60 px-6 py-6 text-center hover:border-primary/50 hover:bg-primary/[0.02] transition-colors"
      >
        <UploadCloud className="h-7 w-7 text-primary" />
        <p className="mt-2 text-xs font-semibold">Drop Markdown, PDF, or OpenAPI specs here — or click to add</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Indexed instantly into department vector memory (mock upload).
        </p>
      </button>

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
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>

      {/* Master-Detail View */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-2.5">
          {filtered.map((doc) => {
            const selected = activeDoc?.id === doc.id;
            const dept = departments.find((d) => d.id === doc.departmentId);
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
                <p className="mt-2 text-[10px] text-muted-foreground">
                  {dept?.name ?? "Company-wide"} · Updated {formatRelativeTime(doc.updatedAt)}
                </p>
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
                <p className="text-xs font-medium text-muted-foreground">{activeDoc.summary}</p>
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

      <Dialog open={uploadOpen} onClose={() => setUploadOpen(false)} title="Add Knowledge Base Document">
        <form onSubmit={handleUpload} className="space-y-3.5">
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="kb-title">
              Document Title
            </label>
            <Input
              id="kb-title"
              required
              placeholder="e.g. API Pagination & Error Handling Standard"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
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
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="kb-dept">
                Scope
              </label>
              <Select id="kb-dept" className="w-full" value={deptId} onChange={(e) => setDeptId(e.target.value)}>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="kb-sum">
              Short Summary
            </label>
            <Input id="kb-sum" placeholder="One-sentence overview..." value={summary} onChange={(e) => setSummary(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="kb-body">
              Content / Rules
            </label>
            <Textarea id="kb-body" required placeholder="Paste markdown, standards, or runbook steps..." value={content} onChange={(e) => setContent(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save & Index</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
