// Standalone all-or-none coordinator: hold every partner, ask the user, confirm one
// partner at a time, and release the rest when one drops out. Dependency-free ES module.
//
// A confirm can fail after a good hold, and a lost reply cannot tell a failed confirm
// from a confirm that happened. Such a partner ends "unknown"; the plan is never
// reported as atomic.
//
// Partner adapter (supplied by the caller):
//   { id, hold(call), confirm(call), release(call) }
// Each method may return a promise of a reply and/or call call.reply(reply) any number
// of times, which lets a partner answer late, twice, or cancel after being held.
//   call: { planId, partnerId, action, attempt, idempotencyKey, request, holdId? }
// idempotencyKey is stable across retries of the same action and hold, so a partner can
// return its earlier answer instead of acting twice.
//
// Replies:
//   hold:    { status: "held", holdId, expiresAt? } | { status: "refused" }
//            A held partner may later reply { status: "refused" } to cancel.
//            expiresAt is a number on the same clock as options.clock. Anything else is ignored.
//   confirm: { status: "confirmed" } | { status: "failed" }   (failed means not booked)
//   release: { status: "released" }   (never for a booking that was already confirmed)
// A partner's holds must expire by themselves. If every reply to a hold is lost, its id is
// unknown here, so it cannot be released.
// A thrown error, a missing reply, or any other reply counts as no answer. Only a valid
// reply stops the attempt timer.
//
// Options:
//   request, planId, timeoutMs, retries, clock
//   confirmOrder    partner ids, hardest to replace first; default is the given order
//   beforeConfirm   async (plan) => boolean; user approval before the first confirm.
//                   Only true approves. Anything else declines. Omitted means approved.
//   expiryMarginMs  do not confirm a hold that expires within this margin
//   onEvent         (event) => void, called for every event as it happens:
//                   { at, partner, event, state?, detail?, expiresAt? }. Only "held" has expiresAt.
//
// Partner states: pending, held, refused, cancelled, silent, expired, confirmed,
// released, unknown.
// Plan outcomes:
//   confirmed  every partner confirmed
//   released   nothing booked, and every hold taken is released or cancelled
//   declined   beforeConfirm did not return true; holds released
//   unknown    something is booked but not all, a confirm did not clearly succeed, or a
//              hold could not be released

/** Browsers fire a timer with a longer delay at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

const realClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h),
};

export function coordinate(partners, options = {}) {
  if (!Array.isArray(partners) || partners.length === 0) {
    throw new TypeError("coordinate needs at least one partner");
  }
  const ids = partners.map((p) => p.id);
  if (new Set(ids).size !== ids.length) throw new TypeError("partner ids must be unique");
  const {
    request = null,
    planId = "plan-" + Math.random().toString(36).slice(2, 10),
    timeoutMs = 5000,
    retries = 1,
    clock = realClock,
    confirmOrder = ids,
    beforeConfirm = null,
    expiryMarginMs = 0,
    onEvent = null,
  } = options;
  if (
    !Array.isArray(confirmOrder) ||
    confirmOrder.length !== ids.length ||
    new Set(confirmOrder).size !== ids.length ||
    !confirmOrder.every((id) => ids.includes(id))
  ) {
    throw new TypeError("confirmOrder must list every partner id once");
  }

  const parts = partners.map((adapter) => ({
    adapter,
    id: adapter.id,
    state: "pending",
    holdId: null,
    expiresAt: null,
    holds: new Map(), // holdId -> "held" | "releasing" | "released" | "unreleased"
    confirmSent: false,
    holdAnswered: false,
    holdStarted: false,
  }));
  const byId = new Map(parts.map((p) => [p.id, p]));
  const order = confirmOrder.map((id) => byId.get(id));

  const events = [];
  // holding -> approving -> confirming -> done
  let phase = "holding";
  let reason = null;
  let declined = false;
  let nextConfirm = 0; // index in order of the partner being confirmed or next
  let resolveResult;
  const resultPromise = new Promise((r) => (resolveResult = r));
  let resultSent = false;
  let expiryTimer = null;
  let batching = false;

  function emit(part, event, detail) {
    const e = { at: clock.now(), partner: part ? part.id : null, event };
    if (part) e.state = part.state;
    if (detail !== undefined) e.detail = detail;
    if (event === "held" && part.expiresAt != null) e.expiresAt = part.expiresAt;
    events.push(e);
    if (onEvent) {
      try {
        onEvent({ ...e });
      } catch {
        // A listener error must not break the plan.
      }
    }
  }

  const isHeld = (r) => r && r.status === "held" && r.holdId != null;
  const validReply = (action, r) => {
    if (!r) return false;
    if (action === "hold") return isHeld(r) || r.status === "refused";
    if (action === "confirm") return r.status === "confirmed" || r.status === "failed";
    return r.status === "released";
  };
  const expiring = (p) => p.expiresAt != null && clock.now() + expiryMarginMs >= p.expiresAt;
  const bookedCount = () => parts.filter((p) => p.confirmSent && p.state === "confirmed").length;

  // Sends one action, retrying on timeout up to "retries" more times. Only a valid reply
  // counts as an answer. onReply sees every reply, including invalid, late and duplicate
  // ones. Resolves nothing; onGiveUp runs once when the last attempt times out unanswered.
  function send(part, action, holdId, onReply, onGiveUp) {
    const key = planId + ":" + part.id + ":" + action + (action === "hold" ? "" : ":" + holdId);
    let attempts = 0;
    let answered = false;
    let timer = null; // of the latest attempt; the earlier ones have run out
    const attemptOnce = () => {
      if (answered) return;
      if (action === "hold" && (phase === "done" || part.holdAnswered)) return;
      attempts += 1;
      const attempt = attempts;
      const rec = { timedOut: false, answered: false };
      timer = clock.setTimeout(() => {
        rec.timedOut = true;
        if (rec.answered || answered) return;
        emit(part, action + "_timeout", "attempt " + attempt);
        // After a stop, another confirm could book a partner that the plan no longer wants.
        const stopRetry =
          (action === "hold" && (phase === "done" || part.holdAnswered)) ||
          (action === "confirm" && phase === "done");
        if (attempts <= retries && !stopRetry) attemptOnce();
        else if (!answered) onGiveUp();
      }, timeoutMs);

      let viaCallback = false;
      const deliver = (reply) => {
        onReply(reply, { late: rec.timedOut, attempt });
        if (!validReply(action, reply)) {
          emit(part, "invalid_reply", action + " " + (reply && reply.status));
          return;
        }
        rec.answered = true;
        answered = true;
        clock.clearTimeout(timer);
      };
      const call = {
        planId,
        partnerId: part.id,
        action,
        attempt,
        idempotencyKey: key,
        request,
        reply: (reply) => {
          viaCallback = true;
          deliver(reply);
        },
      };
      if (action !== "hold") call.holdId = holdId;
      emit(part, action + "_sent", "attempt " + attempt);
      let ret;
      try {
        ret = part.adapter[action](call);
      } catch (err) {
        emit(part, action + "_error", String(err?.message ?? err));
        return;
      }
      if (ret && typeof ret.then === "function") {
        ret.then(
          (v) => {
            if (v !== undefined && !viaCallback) deliver(v);
          },
          (err) => emit(part, action + "_error", String(err?.message ?? err)),
        );
      } else if (ret !== undefined && !viaCallback) {
        deliver(ret);
      }
    };
    attemptOnce();
  }

  function releaseHold(part, holdId) {
    const s = part.holds.get(holdId);
    if (s === "releasing" || s === "released") return;
    part.holds.set(holdId, "releasing");
    send(
      part,
      "release",
      holdId,
      (reply) => {
        if (!reply || reply.status !== "released") return;
        if (part.holds.get(holdId) === "released") {
          emit(part, "duplicate_reply", "release");
          return;
        }
        part.holds.set(holdId, "released");
        emit(part, "released", holdId);
        const open = [...part.holds.values()].some((v) => v !== "released");
        if (!open && !["confirmed", "unknown", "cancelled", "expired", "refused"].includes(part.state)) {
          part.state = "released";
          emit(part, "state", "released");
        }
        update();
      },
      () => {
        if (part.holds.get(holdId) === "released") return;
        part.holds.set(holdId, "unreleased");
        if (part.state !== "confirmed") {
          part.state = "unknown";
          emit(part, "release_unanswered", holdId);
        }
        update();
      },
    );
  }

  function releaseIfOpen(part) {
    if (part.holdId != null && part.holds.get(part.holdId) === "held") releaseHold(part, part.holdId);
  }

  // Stops the plan before or during confirming. Releases every open hold, except that of a
  // partner whose confirm is on its way: it may already be booked, so its answer decides.
  function stop(why) {
    if (phase === "done") return;
    phase = "done";
    reason = why;
    batching = true;
    emit(null, "stop", why);
    for (const p of parts) {
      if (p.state === "held" && !p.confirmSent) releaseIfOpen(p);
    }
    batching = false;
    update();
  }

  function onHoldReply(part, reply) {
    if (isHeld(reply)) {
      const id = reply.holdId;
      if (part.holds.has(id)) {
        emit(part, "duplicate_reply", "hold " + id);
        return;
      }
      if (phase !== "done" && part.state === "pending") {
        part.holdAnswered = true;
        part.state = "held";
        part.holdId = id;
        part.expiresAt = Number.isFinite(reply.expiresAt) ? reply.expiresAt : null;
        part.holds.set(id, "held");
        emit(part, "held", id);
        if (expiring(part) && phase === "holding") {
          part.state = "expired";
          emit(part, "expired");
          stop(part.id + " hold expired");
        } else if (phase === "holding" && parts.every((p) => p.state === "held")) {
          queueMicrotask(() => approve());
        }
        return;
      }
      // Not usable: arrived after a stop, after we gave up on this partner, or it is a
      // second hold id. Release it so nothing is stranded.
      part.holds.set(id, "held");
      if (part.holdId == null) part.holdId = id;
      emit(part, "unused_hold", id);
      releaseHold(part, id);
      return;
    }
    if (reply && reply.status === "refused") {
      if (part.state === "pending") {
        part.holdAnswered = true;
        part.state = "refused";
        emit(part, "refused");
        if (phase !== "done") stop(part.id + " refused");
        else update();
        return;
      }
      // Cancel after hold. It counts only before this partner's confirm is sent.
      if (part.state === "held" && !part.confirmSent) {
        part.state = "cancelled";
        if (part.holdId != null) part.holds.set(part.holdId, "released");
        emit(part, "cancelled");
        if (phase !== "done") stop(part.id + " cancelled");
        else update();
        return;
      }
      emit(part, "ignored_reply", "refused");
      return;
    }
  }

  async function approve() {
    if (phase !== "holding") return; // stopped before approval ran
    phase = "approving";
    emit(null, "all_held");
    let ok = true;
    if (beforeConfirm) {
      try {
        ok = (await beforeConfirm(snapshot())) === true;
      } catch (err) {
        ok = false;
        emit(null, "before_confirm_error", String(err?.message ?? err));
      }
    }
    if (phase !== "approving") return; // cancelled or expired while waiting
    if (!ok) {
      declined = true;
      stop("declined");
      return;
    }
    phase = "confirming";
    emit(null, "approved");
    confirmNext();
  }

  function confirmNext() {
    if (phase !== "confirming") return;
    if (nextConfirm >= order.length) {
      phase = "done";
      update();
      return;
    }
    // Any held partner whose hold is gone or about to expire drops the plan.
    const stale = parts.find((p) => p.state === "held" && expiring(p));
    if (stale) {
      stale.state = "expired";
      emit(stale, "expired");
      stop(stale.id + " hold expired");
      return;
    }
    const p = order[nextConfirm];
    if (p.state !== "held") {
      stop(p.id + " " + p.state);
      return;
    }
    p.confirmSent = true;
    send(
      p,
      "confirm",
      p.holdId,
      (reply) => onConfirmReply(p, reply),
      () => {
        if (p.state === "held" && p.confirmSent) {
          p.state = "unknown";
          emit(p, "confirm_unanswered");
          confirmFailed(p, false);
        }
        update();
      },
    );
  }

  function onConfirmReply(part, reply) {
    const status = reply && reply.status;
    if (status === "confirmed") {
      if (part.state === "confirmed") {
        emit(part, "duplicate_reply", "confirm");
        return;
      }
      const wasCurrent = phase === "confirming" && order[nextConfirm] === part;
      part.state = "confirmed";
      emit(part, "confirmed");
      if (wasCurrent) {
        nextConfirm += 1;
        confirmNext();
      }
      update();
      return;
    }
    if (status === "failed" && part.state === "held" && part.confirmSent) {
      emit(part, "confirm_failed");
      confirmFailed(part, true);
      return;
    }
    emit(part, "ignored_reply", "confirm " + status);
  }

  // clear: the partner said it did not book. Otherwise the outcome is unknown.
  function confirmFailed(part, clear) {
    const first = bookedCount() === 0 && clear;
    if (clear) {
      part.state = "held"; // still holds; released below unless booked elsewhere
    }
    if (phase !== "confirming") {
      if (clear) releaseIfOpen(part);
      update();
      return;
    }
    phase = "done";
    reason = part.id + (clear ? " confirm failed" : " confirm unanswered");
    batching = true;
    emit(null, "stop", reason);
    if (first) {
      // Nothing is booked yet, so release everything, including this partner's hold.
      for (const p of parts) if (p.state === "held") releaseIfOpen(p);
    } else {
      if (!clear) part.state = "unknown";
      else releaseIfOpen(part);
      // Release partners not yet asked to confirm.
      for (const p of parts) {
        if (!p.confirmSent && p.state === "held") releaseIfOpen(p);
      }
    }
    batching = false;
    update();
  }

  function releasesPending() {
    return parts.some((p) => [...p.holds.values()].includes("releasing"));
  }

  function snapshot() {
    const bookedIds = parts.filter((p) => p.state === "confirmed").map((p) => p.id);
    const unknownIds = parts.filter((p) => p.state === "unknown").map((p) => p.id);
    const stranded = parts.filter((p) => p.state === "held" || p.state === "unknown").length;
    let outcome;
    if (bookedIds.length === parts.length) outcome = "confirmed";
    else if (bookedIds.length > 0 || unknownIds.length > 0 || stranded > 0) outcome = "unknown";
    else if (declined) outcome = "declined";
    else outcome = "released";
    return {
      planId,
      outcome,
      reason,
      booked: bookedIds.length,
      stranded,
      bookedIds,
      unknownIds,
      partners: parts.map((p) => ({ id: p.id, state: p.state, holdId: p.holdId })),
      events: events.slice(),
    };
  }

  function update() {
    if (batching) return;
    if (phase !== "done" || releasesPending()) return;
    // After a stop, a partner still pending may yet answer with a hold; wait for its
    // answer or its timeout.
    if (parts.some((p) => p.state === "pending" && p.holdStarted)) return;
    if (parts.some((p) => p.confirmSent && p.state === "held" && p.holds.get(p.holdId) === "held")) return;
    if (!resultSent) {
      resultSent = true;
      clock.clearTimeout(expiryTimer);
      const snap = snapshot();
      snap.snapshot = snapshot;
      resolveResult(snap);
    }
  }

  // Expiry is checked on one timer while holds are outstanding before confirming.
  function watchExpiry() {
    clock.clearTimeout(expiryTimer);
    const held = parts.filter((p) => p.state === "held" && p.expiresAt != null);
    if (held.length === 0 || (phase !== "holding" && phase !== "approving")) return;
    const next = Math.min(...held.map((p) => p.expiresAt));
    expiryTimer = clock.setTimeout(() => {
      if (phase !== "holding" && phase !== "approving") return;
      const stale = parts.find((p) => p.state === "held" && clock.now() >= p.expiresAt);
      if (stale) {
        stale.state = "expired";
        emit(stale, "expired");
        stop(stale.id + " hold expired");
        return;
      }
      watchExpiry();
    }, Math.min(LONGEST_TIMER_MS, Math.max(0, next - clock.now())));
  }

  for (const part of parts) {
    // A partner not yet asked when the plan stopped is never asked.
    if (phase === "done") break;
    part.holdStarted = true;
    send(
      part,
      "hold",
      null,
      (reply) => {
        const before = part.state;
        onHoldReply(part, reply);
        if (before === "pending" && part.state === "held") watchExpiry();
      },
      () => {
        if (part.state !== "pending") return;
        part.state = "silent";
        emit(part, "silent");
        if (phase !== "done") stop(part.id + " silent");
        else update();
      },
    );
  }

  return resultPromise;
}
