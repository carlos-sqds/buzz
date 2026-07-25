import * as React from "react";
import { Download, Eye, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { fetchMediaBytes } from "@/shared/api/tauriMedia";
import { invokeTauri } from "@/shared/api/tauri";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/shared/ui/attachment";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { useSmoothCorners } from "@/shared/ui/smoothCorners";

const MARKDOWN_PREVIEW_MAX_BYTES = 256 * 1024;
const MARKDOWN_PREVIEW_ERROR_MESSAGE =
  "Couldn't load preview. Download the file instead.";

type PreviewState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "ready"; content: string }
  | { phase: "empty" }
  | { phase: "oversize"; maxBytes: number }
  | { phase: "error" };

/** Human-readable byte size: "820 B", "12.4 KB", "3.1 MB". */
function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i += 1;
  }
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${units[i]}`;
}

/**
 * File card for a generic (non-image, non-video) attachment: icon, filename,
 * size, and a download action.
 *
 * Downloads go through the native `download_file` Tauri command (HTTP inside
 * the app's tunnel + a save dialog), not a plain `<a download>` link. A bare
 * link navigates the webview to the blob URL, which escapes to the OS browser
 * and gets bounced to a corporate CDN interstitial ("browser not supported").
 * The native command mirrors the image-download path.
 */
export function FileCard({
  href,
  filename,
  previewKind,
  renderMarkdownPreview,
  size,
}: {
  href: string;
  filename: string;
  previewKind?: "markdown";
  renderMarkdownPreview?: (content: string) => React.ReactNode;
  size?: number;
}) {
  const cardRef = React.useRef<HTMLButtonElement | null>(null);
  const sizeLabel = size != null ? formatFileSize(size) : "";
  const canPreviewMarkdown =
    previewKind === "markdown" && renderMarkdownPreview != null;
  useSmoothCorners(cardRef);

  function handleDownload() {
    invokeTauri("download_file", { url: href, filename }).catch(
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : "Download failed";
        toast.error(msg);
      },
    );
  }

  if (canPreviewMarkdown) {
    return (
      <MarkdownPreviewFileCard
        filename={filename}
        href={href}
        renderMarkdownPreview={renderMarkdownPreview}
        size={size}
        sizeLabel={sizeLabel}
        onDownload={handleDownload}
      />
    );
  }

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={handleDownload}
      data-testid="file-card"
      className="my-1 inline-flex max-w-sm items-center gap-3 rounded-2xl border border-border/70 bg-muted/40 px-3 py-2 text-left no-underline transition-colors hover:bg-muted/70"
      style={{ borderRadius: "1rem" }}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-background text-muted-foreground">
        <FileText className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">
          {filename}
        </span>
        {sizeLabel ? (
          <span className="block text-xs text-muted-foreground">
            {sizeLabel}
          </span>
        ) : null}
      </span>
      <Download className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

function MarkdownPreviewFileCard({
  filename,
  href,
  renderMarkdownPreview,
  size,
  sizeLabel,
  onDownload,
}: {
  filename: string;
  href: string;
  renderMarkdownPreview: (content: string) => React.ReactNode;
  size?: number;
  sizeLabel: string;
  onDownload: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [previewState, setPreviewState] = React.useState<PreviewState>({
    phase: "idle",
  });
  const requestIdRef = React.useRef(0);
  const inFlightRef = React.useRef(false);

  const metadata = sizeLabel || "Markdown";

  async function loadPreview() {
    if (inFlightRef.current || previewState.phase === "ready") return;

    if (size != null && size > MARKDOWN_PREVIEW_MAX_BYTES) {
      setPreviewState({
        maxBytes: MARKDOWN_PREVIEW_MAX_BYTES,
        phase: "oversize",
      });
      return;
    }

    inFlightRef.current = true;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setPreviewState({ phase: "loading" });

    try {
      const bytes = await fetchMediaBytes(href);
      if (requestIdRef.current !== requestId) return;

      if (bytes.byteLength > MARKDOWN_PREVIEW_MAX_BYTES) {
        setPreviewState({
          maxBytes: MARKDOWN_PREVIEW_MAX_BYTES,
          phase: "oversize",
        });
        return;
      }

      const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      setPreviewState(
        content.trim().length === 0
          ? { phase: "empty" }
          : { content, phase: "ready" },
      );
    } catch (err) {
      console.warn("Failed to load Markdown attachment preview", err);
      setPreviewState({ phase: "error" });
      toast.error(MARKDOWN_PREVIEW_ERROR_MESSAGE);
    } finally {
      inFlightRef.current = false;
    }
  }

  function handlePreview() {
    setOpen(true);
    void loadPreview();
  }

  return (
    <>
      <Attachment
        className="my-1 inline-flex w-fit max-w-full shadow-none"
        data-preview-kind="markdown"
        data-testid="file-card"
      >
        <AttachmentTrigger
          aria-label={`Preview ${filename}`}
          data-testid="file-card-trigger"
          onClick={handlePreview}
        />
        <AttachmentMedia>
          <FileText />
        </AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle
            className="overflow-visible whitespace-normal text-clip"
            title={filename}
          >
            {filename}
          </AttachmentTitle>
          <AttachmentDescription className="overflow-visible whitespace-normal text-clip">
            {metadata}
          </AttachmentDescription>
        </AttachmentContent>
        <AttachmentActions
          aria-label={`Actions for ${filename}`}
          className="ml-4 gap-2"
          role="group"
        >
          <AttachmentAction
            aria-label={`Download ${filename}`}
            data-testid="file-card-download"
            onClick={onDownload}
            size="icon"
            title="Download"
            type="button"
            variant="ghost"
          >
            <Download />
          </AttachmentAction>
          <AttachmentAction
            className="text-primary-foreground shadow-none hover:bg-primary/90 hover:text-primary-foreground hover:shadow-none"
            data-testid="file-card-preview"
            onClick={handlePreview}
            size="sm"
            type="button"
            variant="default"
          >
            <Eye />
            Preview
          </AttachmentAction>
        </AttachmentActions>
      </Attachment>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="w-[calc(100vw-2rem)] max-w-3xl gap-0 overflow-hidden p-0"
          data-testid="markdown-file-preview-dialog"
        >
          <DialogHeader className="border-b border-border/70 px-5 py-4 pr-12">
            <DialogTitle
              className="truncate text-base leading-6"
              title={filename}
            >
              {filename}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Preview of {filename}
            </DialogDescription>
          </DialogHeader>
          <div
            className="max-h-[min(72vh,720px)] overflow-x-auto overflow-y-auto px-5 py-4"
            data-testid="markdown-file-preview-body"
          >
            {previewState.phase === "loading" ? (
              <div
                className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground"
                data-testid="markdown-file-preview-loading"
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading preview...
              </div>
            ) : previewState.phase === "ready" ? (
              <div className="text-sm">
                {renderMarkdownPreview(previewState.content)}
              </div>
            ) : previewState.phase === "empty" ? (
              <p
                className="py-8 text-center text-sm text-muted-foreground"
                data-testid="markdown-file-preview-empty"
              >
                This document is empty.
              </p>
            ) : previewState.phase === "oversize" ? (
              <p
                className="py-8 text-center text-sm text-muted-foreground"
                data-testid="markdown-file-preview-oversize"
              >
                Files larger than {formatFileSize(previewState.maxBytes)} need
                to be downloaded.
              </p>
            ) : previewState.phase === "error" ? (
              <p
                className="py-8 text-center text-sm text-muted-foreground"
                data-testid="markdown-file-preview-error"
              >
                {MARKDOWN_PREVIEW_ERROR_MESSAGE}
              </p>
            ) : null}
          </div>
          <DialogFooter className="border-t border-border/70 px-5 py-3">
            <Button
              data-testid="markdown-file-preview-download"
              onClick={onDownload}
              type="button"
              variant="outline"
            >
              <Download />
              Download
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
