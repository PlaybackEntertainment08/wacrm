'use client';

// ============================================================
// TransferOwnershipDialog — Settings → Members
//
// Owner-only flow to hand the account to another member. Backed by
// POST /api/account/transfer-ownership, which wraps the atomic
// `transfer_account_ownership` SECURITY DEFINER RPC (migration 018):
// it promotes the target to 'owner' and demotes the caller to
// 'admin' in one transaction.
//
// This is deliberately a separate, friction-ful dialog rather than
// an option in the inline role dropdown — the route's own comment
// calls out the "I clicked the role dropdown by mistake and handed
// my account away" failure mode. So we make the consequence explicit
// (a member picker + an acknowledgement the caller must tick) before
// the confirm button unlocks.
//
// After a successful transfer the caller is no longer the owner, so
// the parent re-fetches both the profile (via useAuth.refreshProfile,
// which flips `isOwner` off everywhere) and the member roster.
// ============================================================

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeftRight, Crown, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { AccountRole } from '@/lib/auth/roles';

interface TransferCandidate {
  user_id: string;
  full_name: string;
  email: string | null;
  role: AccountRole;
}

interface TransferOwnershipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Full member roster from the parent. The current owner (self) is
   *  filtered out below — you can't transfer ownership to yourself. */
  members: TransferCandidate[];
  /** The current owner's user_id, excluded from the candidate list. */
  currentUserId: string | undefined;
  /** Called after a successful transfer so the parent can refresh the
   *  auth profile (to flip `isOwner`) and reload the roster. */
  onTransferred: () => void;
}

function memberLabel(m: TransferCandidate): string {
  return m.full_name?.trim() || m.email || 'Unnamed member';
}

export function TransferOwnershipDialog({
  open,
  onOpenChange,
  members,
  currentUserId,
  onTransferred,
}: TransferOwnershipDialogProps) {
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Everyone except the current owner. The RPC promotes any member to
  // owner regardless of their current role, so we don't filter by role.
  const candidates = useMemo(
    () => members.filter((m) => m.user_id !== currentUserId),
    [members, currentUserId],
  );

  const selected = candidates.find((m) => m.user_id === selectedUserId) ?? null;

  function reset() {
    setSelectedUserId(null);
    setAcknowledged(false);
    setSubmitting(false);
  }

  async function handleTransfer() {
    if (!selected) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/account/transfer-ownership', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newOwnerUserId: selected.user_id }),
      });

      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || 'Failed to transfer ownership');
        // Leave the dialog open so the admin can retry or pick a
        // different member — `reset()` would wipe their selection.
        setSubmitting(false);
        return;
      }

      toast.success(`${memberLabel(selected)} is now the owner`);
      onTransferred();
      onOpenChange(false);
    } catch (err) {
      console.error('[TransferOwnershipDialog] transfer error:', err);
      toast.error('Could not reach the server. Try again?');
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Reset on close so a re-open starts clean (no stale selection
        // or a pre-ticked acknowledgement).
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="bg-slate-900 border-slate-700 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <ArrowLeftRight className="size-4 text-amber-400" />
            Transfer ownership
          </DialogTitle>
          <DialogDescription className="text-slate-400">
            Hand this account to another member. They become the{' '}
            <span className="font-medium text-slate-300">Owner</span> and you
            are demoted to <span className="font-medium text-slate-300">Admin</span>.
            Only the new owner can transfer it back.
          </DialogDescription>
        </DialogHeader>

        {candidates.length === 0 ? (
          // No one to transfer to — the owner is the sole member. Point
          // them at the invite flow rather than showing an empty Select.
          <div className="rounded-md border border-slate-700 bg-slate-800/50 px-4 py-6 text-center">
            <Crown className="mx-auto size-6 text-slate-600" />
            <p className="mt-2 text-sm text-slate-300">
              You&apos;re the only member.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Invite a teammate first, then you can transfer ownership to
              them.
            </p>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label className="text-slate-300">New owner</Label>
              <Select
                value={selectedUserId}
                onValueChange={(v) => {
                  setSelectedUserId((v as string) || null);
                  // Re-arm the acknowledgement whenever the target
                  // changes, so the tick always refers to the member
                  // currently shown in the warning.
                  setAcknowledged(false);
                }}
              >
                <SelectTrigger className="w-full bg-slate-800 border-slate-700 text-white">
                  <SelectValue placeholder="Select a teammate…" />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {memberLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selected?.email && (
                <p className="text-xs text-slate-500">{selected.email}</p>
              )}
            </div>

            {/* Acknowledgement gate. Mirrors the route's intent that a
                transfer must be a deliberate act — the confirm button
                stays disabled until both a target is picked and this is
                ticked. Native checkbox (no checkbox primitive in the UI
                kit) styled to the slate/primary theme. */}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                disabled={!selected}
                className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-slate-600 bg-slate-800 accent-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span className="text-xs text-amber-200">
                I understand that{' '}
                <span className="font-semibold text-amber-100">
                  {selected ? memberLabel(selected) : 'the selected member'}
                </span>{' '}
                will become the owner and I&apos;ll be demoted to Admin,
                losing owner-only permissions.
              </span>
            </label>
          </div>
        )}

        <DialogFooter className="bg-slate-900 border-slate-700">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </Button>
          {candidates.length > 0 && (
            <Button
              onClick={handleTransfer}
              disabled={!selected || !acknowledged || submitting}
              className="bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Transferring…
                </>
              ) : (
                <>
                  <Crown className="size-4" />
                  Transfer ownership
                </>
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
