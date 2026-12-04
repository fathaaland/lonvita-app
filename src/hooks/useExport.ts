"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useJobStatus } from "@/lib/query/useJobStatus";
import { toast } from "sonner";

import type { ExportRequestInput, ExportStatusResponse } from "@/lib/exports/contracts";

/** After this the dialog stops waiting; the worker's export-ready job notifies the user instead. */
const POLL_TIMEOUT_MS = 60_000;

const BACKGROUND_MESSAGE = "Report se dokončí na pozadí — dáme vám vědět v notifikacích.";

const errorMessage = async (res: Response, fallback: string) => {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return res.status === 429 || res.status === 503 ? (body?.error ?? fallback) : fallback;
};

const fetchExportStatus = async (id: string): Promise<ExportStatusResponse | null> => {
  const res = await fetch(`/api/exports/${id}`, { credentials: "include", cache: "no-store" });
  return res.ok ? ((await res.json()) as ExportStatusResponse) : null;
};

const exportFinished = (status: ExportStatusResponse) => status.status === "done" || status.status === "failed";

/**
 * Asks the worker for a report file, watches it until it's rendered (lib/query/useJobStatus) and
 * then downloads it. Leaving the page (or waiting past the timeout) doesn't lose it: the file is
 * still generated and the "report je připraven" notification links to it.
 *
 * `pending` is the key of the export in flight (e.g. "community-report:pdf"), for button spinners.
 */
export function useExport() {
  const [pending, setPending] = useState<string | null>(null);
  const [exportId, setExportId] = useState<string | null>(null);
  const pendingRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (pendingRef.current) toast.info(BACKGROUND_MESSAGE);
    },
    [],
  );

  const finish = useCallback(() => {
    pendingRef.current = null;
    setPending(null);
    setExportId(null);
  }, []);

  const onFinished = useCallback(
    (status: ExportStatusResponse) => {
      if (status.status === "done") {
        window.location.assign(`/api/exports/${exportId}/download`);
        toast.success("Report stažen.");
      } else {
        toast.error("Report se nepodařilo vygenerovat.");
      }
      finish();
    },
    [exportId, finish],
  );

  const onTimeout = useCallback(() => {
    toast.info(BACKGROUND_MESSAGE);
    finish();
  }, [finish]);

  useJobStatus({
    jobKey: exportId,
    fetchStatus: fetchExportStatus,
    isFinished: exportFinished,
    onFinished,
    onTimeout,
    timeoutMs: POLL_TIMEOUT_MS,
  });

  const start = useCallback(async (request: ExportRequestInput) => {
    if (pendingRef.current) return;
    const key = `${request.kind}:${request.format}`;
    pendingRef.current = key;
    setPending(key);
    try {
      const res = await fetch("/api/exports", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!res.ok) {
        toast.error(await errorMessage(res, "Report se nepodařilo spustit."));
        finish();
        return;
      }
      const { id } = (await res.json()) as { id: number };
      setExportId(String(id));
    } catch {
      toast.error("Report se nepodařilo vygenerovat.");
      finish();
    }
  }, [finish]);

  return { start, pending };
}
