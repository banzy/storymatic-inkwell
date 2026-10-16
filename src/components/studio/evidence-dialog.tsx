import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getEvidenceSource } from "@/lib/story.functions";

export type EvidenceRequest = {
  projectId: string;
  sceneId: string;
  revisionId: string;
  quote: string;
};

export function EvidenceDialog({
  request,
  onClose,
  onOpenScene,
}: {
  request: EvidenceRequest | null;
  onClose: () => void;
  onOpenScene: (sceneId: string, quote: string) => void;
}) {
  const get = useServerFn(getEvidenceSource);
  const source = useQuery({
    queryKey: ["evidence-source", request],
    queryFn: () => get({ data: request! }),
    enabled: Boolean(request),
    staleTime: 0,
  });
  const data = source.data;
  const start = data?.text.indexOf(data.quote) ?? -1;
  return (
    <Dialog
      open={Boolean(request)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{data?.title ?? "Source passage"}</DialogTitle>
          <DialogDescription>
            {data
              ? data.current
                ? "This saved passage matches the current scene."
                : "Historical source: this scene has changed. This reading is not evidence of the current draft."
              : "Checking the saved source…"}
          </DialogDescription>
        </DialogHeader>
        {source.isError && (
          <p role="alert" className="text-sm">
            The source could not be opened.{" "}
            <Button variant="link" onClick={() => void source.refetch()}>
              Try again
            </Button>
          </p>
        )}
        {data && (
          <>
            <p className="text-xs text-muted-foreground">
              Saved {new Date(data.createdAt).toLocaleString()}
            </p>
            <p className="whitespace-pre-wrap font-serif leading-relaxed">
              {data.text.slice(0, start)}
              <mark>{data.quote}</mark>
              {data.text.slice(start + data.quote.length)}
            </p>
            {data.current && (
              <Button
                variant="outline"
                onClick={() => {
                  if (request) onOpenScene(request.sceneId, request.quote);
                  onClose();
                }}
              >
                Open passage in manuscript
              </Button>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
