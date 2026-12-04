"use client";

import { useActionState } from "react";
import { createJobAction, type NewJobState } from "./actions";

type Engineer = { id: string; name: string; phone: string };

export function JobForm({ engineers }: { engineers: Engineer[] }) {
  const [state, action, pending] = useActionState<NewJobState, FormData>(createJobAction, {});
  const v = state.values ?? {};
  // Remount on each result so React 19's post-submit form reset picks up the returned values.
  const formKey = JSON.stringify(v);

  return (
    <form key={formKey} action={action} className="glass flex flex-col gap-4 p-4 sm:p-5">
      <fieldset className="flex gap-4">
        <legend className="mb-1.5 text-sm font-medium">Job type</legend>
        {(["delivery", "repair"] as const).map((t) => (
          <label key={t} className="flex min-h-11 items-center gap-2">
            <input type="radio" name="type" value={t} defaultChecked={(v.type ?? "delivery") === t} />
            {t === "delivery" ? "Delivery" : "Repair"}
          </label>
        ))}
      </fieldset>

      <Field label="Client name" name="clientName" defaultValue={v.clientName} />
      <Field label="Client phone" name="clientPhone" type="tel" inputMode="tel" defaultValue={v.clientPhone} />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Site address
        <textarea name="address" rows={2} required defaultValue={v.address} className="field" />
      </label>
      <Field label="Hardware or serial number" name="hardwareDetails" defaultValue={v.hardwareDetails} />

      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Assigned engineer
        <select name="assignedTo" required defaultValue={v.assignedTo ?? ""} className="field">
          <option value="" disabled>
            Select an engineer
          </option>
          {engineers.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </label>

      <div className="rounded-xl border border-line bg-white/60 p-3">
        <Field label="Google Maps link" name="mapsLink" defaultValue={v.mapsLink} required={false} />
        <p className="my-2 text-xs text-muted">Or enter the pin coordinates yourself.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Latitude" name="siteLat" inputMode="decimal" defaultValue={v.siteLat} required={false} />
          <Field label="Longitude" name="siteLng" inputMode="decimal" defaultValue={v.siteLng} required={false} />
        </div>
      </div>

      {state.error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {state.error}
        </p>
      )}
      <button disabled={pending} className="btn btn-primary">
        {pending ? "Creating" : "Create and notify engineer"}
      </button>
    </form>
  );
}

function Field({
  label,
  name,
  type = "text",
  inputMode,
  defaultValue,
  required = true,
}: {
  label: string;
  name: string;
  type?: string;
  inputMode?: "tel" | "decimal";
  defaultValue?: string;
  required?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      <input
        name={name}
        type={type}
        inputMode={inputMode}
        required={required}
        defaultValue={defaultValue}
        className="field"
      />
    </label>
  );
}
