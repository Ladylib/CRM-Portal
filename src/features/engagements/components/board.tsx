"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import Link from "next/link";
import { useOptimistic, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { EngagementStatus } from "@/generated/prisma/enums";
import { DueDate } from "@/features/deadlines/components/due-date";
import { cn } from "@/lib/utils";
import { changeStatusAction } from "../server/actions";
import {
  checkTransition,
  describeTransition,
  ENGAGEMENT_STATUSES,
  needsConfirmation,
  STATUS_LABEL,
  type TransitionEffect,
} from "../workflow";

export type BoardCardData = {
  id: string;
  name: string;
  status: EngagementStatus;
  preparedById: string | null;
  reviewedById: string | null;
  client: { id: string; displayName: string };
  preparer: { name: string } | null;
  reviewer: { name: string } | null;
  nextDeadline: { name: string; dueDate: Date; overdue: boolean } | null;
};

type Props = {
  cards: BoardCardData[];
  today: Date;
  userId: string;
  canWrite: boolean;
  canSignoff: boolean;
};

type PendingMove = { card: BoardCardData; to: EngagementStatus; effects: TransitionEffect[] };

/** Arrow keys jump the dragged card a whole column left/right (default would nudge by pixels). */
const columnKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  const { active, collisionRect, droppableRects, over } = context;
  const dir = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
  if (!active || !collisionRect || dir === 0) return undefined;
  event.preventDefault();
  const current = (over?.id ?? (active.data.current as { status: EngagementStatus }).status) as EngagementStatus;
  const target = ENGAGEMENT_STATUSES[ENGAGEMENT_STATUSES.indexOf(current) + dir];
  const rect = target && droppableRects.get(target);
  if (!rect) return undefined;
  return { x: rect.left + (rect.width - collisionRect.width) / 2, y: rect.top + 48 };
};

const noopSubscribe = () => () => {};

const collisions: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

export function Board({ cards, today, userId, canWrite, canSignoff }: Props) {
  const [optimisticCards, moveCard] = useOptimistic(cards, (state, m: { id: string; to: EngagementStatus }) =>
    state.map((c) => (c.id === m.id ? { ...c, status: m.to } : c)),
  );
  const [, startTransition] = useTransition();
  const [active, setActive] = useState<BoardCardData | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  // true only after hydration: drag handlers aren't attached in the server-rendered HTML.
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnKeyboardCoordinates }),
  );

  const byId = new Map(optimisticCards.map((c) => [c.id, c]));
  const nameOf = (id: string | number) => byId.get(String(id))?.name ?? "job";
  const announcements: Announcements = {
    onDragStart: ({ active: a }) =>
      `Picked up ${nameOf(a.id)}. Use the left and right arrow keys to choose a column, space to drop, or escape to cancel.`,
    onDragOver: ({ active: a, over }) =>
      over ? `${nameOf(a.id)} is over ${STATUS_LABEL[over.id as EngagementStatus]}.` : undefined,
    onDragEnd: ({ active: a, over }) =>
      over ? `${nameOf(a.id)} dropped on ${STATUS_LABEL[over.id as EngagementStatus]}.` : `${nameOf(a.id)} dropped.`,
    onDragCancel: ({ active: a }) => `Moving ${nameOf(a.id)} was cancelled.`,
  };

  function commit(
    card: BoardCardData,
    to: EngagementStatus,
    extra: { comment?: string; filingReference?: string } = {},
  ) {
    setError(null);
    startTransition(async () => {
      moveCard({ id: card.id, to });
      const result = await changeStatusAction(
        { status: "idle" },
        { engagementId: card.id, to, from: card.status, ...extra },
      );
      if (result.status === "error") setError(`${card.name}: ${result.message}`);
      else setStatus(`${card.name} moved to ${STATUS_LABEL[to]}.`);
    });
  }

  function requestMove(card: BoardCardData, to: EngagementStatus) {
    if (card.status === to) return;
    const check = checkTransition(card, to, userId);
    if (!check.ok) {
      setError(`${card.name}: ${check.reason}`);
      return;
    }
    if (check.requiresSignoffPermission && !canSignoff) {
      setError(`${card.name}: you can't sign off or file jobs.`);
      return;
    }
    if (needsConfirmation(check.effects)) {
      setPending({ card, to, effects: check.effects });
      // Open after render so the dialog has its content.
      requestAnimationFrame(() => dialogRef.current?.showModal());
    } else {
      commit(card, to);
    }
  }

  function onDragStart(e: DragStartEvent) {
    setActive(byId.get(String(e.active.id)) ?? null);
  }

  function onDragEnd(e: DragEndEvent) {
    setActive(null);
    const card = byId.get(String(e.active.id));
    if (card && e.over) requestMove(card, e.over.id as EngagementStatus);
  }

  function closeDialog() {
    dialogRef.current?.close();
    setPending(null);
  }

  return (
    <div className="grid gap-3" data-hydrated={hydrated || undefined}>
      <p id="board-help" className="text-muted-foreground text-sm">
        {canWrite
          ? "Drag a card by its handle to change its status. With a keyboard: focus a handle, press space, use the arrow keys, then space to drop."
          : "You can view the board but not move jobs."}
      </p>
      <div aria-live="polite" className="sr-only">
        {status}
      </div>
      {error && (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 flex items-start justify-between gap-3 rounded-lg border p-3 text-sm"
        >
          <span>{error}</span>
          <button type="button" className="underline underline-offset-4" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={collisions}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActive(null)}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "To move a job, press space or enter to pick it up. Use the left and right arrow keys to choose a column, then press space or enter to drop it, or escape to cancel.",
          },
        }}
      >
        <div className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
          {ENGAGEMENT_STATUSES.map((s) => {
            const columnCards = optimisticCards.filter((c) => c.status === s);
            return (
              <Column key={s} status={s} count={columnCards.length}>
                {columnCards.map((c) => (
                  <Card key={c.id} card={c} today={today} draggable={canWrite} />
                ))}
              </Column>
            );
          })}
        </div>
        <DragOverlay>{active ? <CardBody card={active} today={today} overlay /> : null}</DragOverlay>
      </DndContext>

      <dialog
        ref={dialogRef}
        aria-labelledby="move-dialog-title"
        className="bg-background text-foreground m-auto w-full max-w-md rounded-xl border p-0 shadow-lg backdrop:bg-black/40"
        onClose={() => setPending(null)}
      >
        {pending && (
          <ConfirmMove
            move={pending}
            onCancel={closeDialog}
            onConfirm={(extra) => {
              const p = pending;
              closeDialog();
              commit(p.card, p.to, extra);
            }}
          />
        )}
      </dialog>
    </div>
  );
}

function Column({ status, count, children }: { status: EngagementStatus; count: number; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const headingId = `col-${status}`;
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      className={cn(
        "bg-muted/40 flex min-h-64 flex-col gap-2 rounded-xl border p-2 transition-colors",
        isOver && "border-ring bg-muted",
      )}
    >
      <h2 id={headingId} className="flex items-center justify-between px-1 text-sm font-semibold">
        {STATUS_LABEL[status]}
        <span className="bg-background rounded-full px-2 text-xs font-medium tabular-nums" aria-label={`${count} jobs`}>
          {count}
        </span>
      </h2>
      <ul className="grid gap-2">{children}</ul>
    </section>
  );
}

function Card({ card, today, draggable }: { card: BoardCardData; today: Date; draggable: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: card.id,
    data: { status: card.status },
    disabled: !draggable,
  });
  return (
    <li ref={setNodeRef} className={cn(isDragging && "opacity-40")}>
      <CardBody
        card={card}
        today={today}
        handle={
          draggable ? (
            <button
              type="button"
              className="text-muted-foreground hover:bg-muted focus-visible:ring-ring/50 cursor-grab rounded-md px-1 outline-none focus-visible:ring-3 active:cursor-grabbing"
              aria-label={`Move ${card.name} for ${card.client.displayName} (now ${STATUS_LABEL[card.status]})`}
              {...attributes}
              {...listeners}
            >
              <span aria-hidden="true">⠿</span>
            </button>
          ) : null
        }
      />
    </li>
  );
}

function CardBody({
  card,
  today,
  handle,
  overlay,
}: {
  card: BoardCardData;
  today: Date;
  handle?: ReactNode;
  overlay?: boolean;
}) {
  return (
    <article
      className={cn(
        "bg-background grid gap-1 rounded-lg border p-2.5 text-sm shadow-xs",
        overlay && "rotate-1 shadow-lg",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link href={`/jobs/${card.id}`} className="font-medium underline-offset-4 hover:underline">
          {card.client.displayName}
        </Link>
        {handle}
      </div>
      <span className="text-muted-foreground">{card.name}</span>
      {card.nextDeadline && (
        <span className="text-xs">
          <span className="text-muted-foreground">{card.nextDeadline.name}: </span>
          <DueDate date={card.nextDeadline.dueDate} today={today} />
        </span>
      )}
      <span className="text-muted-foreground text-xs">
        {card.preparer ? `Preparer: ${card.preparer.name}` : "No preparer"}
        {card.reviewer ? ` · Reviewer: ${card.reviewer.name}` : ""}
      </span>
    </article>
  );
}

function ConfirmMove({
  move,
  onCancel,
  onConfirm,
}: {
  move: PendingMove;
  onCancel: () => void;
  onConfirm: (extra: { comment?: string; filingReference?: string }) => void;
}) {
  const filing = move.effects.includes("MARK_FILED");
  return (
    <form
      className="grid gap-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const text = (k: string) => String(fd.get(k) ?? "").trim() || undefined;
        onConfirm({ comment: text("comment"), filingReference: text("filingReference") });
      }}
    >
      <h2 id="move-dialog-title" className="text-lg font-semibold">
        Move {move.card.name} to {STATUS_LABEL[move.to]}?
      </h2>
      <p className="text-sm">
        {move.card.client.displayName}. {describeTransition(move.effects, move.to)}
      </p>
      {filing && (
        <div className="grid gap-1.5">
          <Label htmlFor="board-filing-ref">Filing reference (optional)</Label>
          <Input id="board-filing-ref" name="filingReference" maxLength={100} autoComplete="off" />
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="board-comment">Comment (optional)</Label>
        <Textarea id="board-comment" name="comment" rows={2} maxLength={500} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" autoFocus>
          Confirm
        </Button>
      </div>
    </form>
  );
}
