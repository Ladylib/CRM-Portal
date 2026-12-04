"use client";

import { useActionState, useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/server/action";
import { addTagAction, removeTagAction } from "../server/actions";

type Tag = { id: string; name: string };

export function TagEditor({
  clientId,
  tags,
  suggestions,
  canEdit,
}: {
  clientId: string;
  tags: Tag[];
  suggestions: Tag[];
  canEdit: boolean;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(addTagAction, { status: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (state.status === "success" && inputRef.current) inputRef.current.value = "";
  }, [state]);

  return (
    <div className="grid gap-3">
      {tags.length === 0 ? (
        <p className="text-muted-foreground text-sm">No tags.</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label="Tags">
          {tags.map((t) => (
            <li key={t.id}>
              <Badge variant="secondary" className="gap-1">
                {t.name}
                {canEdit && (
                  <form action={removeTagAction} className="contents">
                    <input type="hidden" name="clientId" value={clientId} />
                    <input type="hidden" name="tagId" value={t.id} />
                    <button
                      type="submit"
                      className="hover:bg-muted focus-visible:outline-ring ml-1 rounded-sm px-1 focus-visible:outline-2"
                      aria-label={`Remove tag ${t.name}`}
                    >
                      ×
                    </button>
                  </form>
                )}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form action={action} className="grid gap-1.5" noValidate>
          <input type="hidden" name="clientId" value={clientId} />
          <Label htmlFor={`add-tag-${clientId}`}>Add tag</Label>
          <div className="flex gap-2">
            <Input
              ref={inputRef}
              id={`add-tag-${clientId}`}
              name="name"
              defaultValue={state.status === "error" ? (state.values?.name ?? "") : ""}
              list={`tag-suggestions-${clientId}`}
              autoComplete="off"
              className="w-48"
              aria-describedby={`add-tag-msg-${clientId}`}
            />
            <datalist id={`tag-suggestions-${clientId}`}>
              {suggestions.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
            <Button type="submit" variant="outline" disabled={pending}>
              Add
            </Button>
          </div>
          <p
            id={`add-tag-msg-${clientId}`}
            role={state.status === "error" ? "alert" : undefined}
            className="text-destructive text-sm"
          >
            {state.status === "error" ? (state.fieldErrors?.name?.[0] ?? state.message) : ""}
          </p>
        </form>
      )}
    </div>
  );
}
