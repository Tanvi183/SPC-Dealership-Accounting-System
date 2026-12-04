"use client";

import { Plus, Trash2 } from "lucide-react";

export interface CategoryFieldDef {
  key: string;
  label: string;
  type?: "text" | "number";
  required?: boolean;
}

export interface EditableCategoryField {
  key: string;
  label: string;
  type: "text" | "number";
  required: boolean;
  lockedKey?: boolean;
}

export function makeFieldKey(label: string): string {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/(^_|_$)/g, "");
}

/** Saved field definitions -> editor rows (existing keys stay locked so attribute data is kept). */
export function toEditableFields(defs: CategoryFieldDef[]): EditableCategoryField[] {
  return defs.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type === "number" ? "number" : "text",
    required: Boolean(f.required),
    lockedKey: true,
  }));
}

/** Editor rows -> the JSON the server actions read from "fieldDefinitionsJson". */
export function serializeFields(fields: EditableCategoryField[]) {
  return fields
    .map((f) => ({
      key: f.lockedKey ? f.key : makeFieldKey(f.key || f.label),
      label: f.label.trim(),
      type: f.type,
      required: f.required,
    }))
    .filter((f) => f.label && f.key);
}

export function FieldDefinitionBuilder({
  fields,
  onChange,
}: {
  fields: EditableCategoryField[];
  onChange: (next: EditableCategoryField[]) => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-slate-800">
          Custom Product Fields (stable keys preserved on rename)
        </p>
        <button
          type="button"
          onClick={() => onChange([...fields, { key: "", label: "", type: "text", required: false }])}
          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Field
        </button>
      </div>

      {fields.map((field, idx) => {
        const displayKey = field.lockedKey ? field.key : makeFieldKey(field.label);
        return (
          <div key={idx} className="grid items-center gap-2 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <input
                value={field.label}
                onChange={(e) => {
                  const nextLabel = e.target.value;
                  onChange(
                    fields.map((item, i) =>
                      i === idx
                        ? {
                            ...item,
                            label: nextLabel,
                            key: item.lockedKey ? item.key : makeFieldKey(nextLabel),
                          }
                        : item
                    )
                  );
                }}
                placeholder="Field label (e.g. Thickness, Length, Color)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              {displayKey && (
                <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                  key: {displayKey} {field.lockedKey ? "(locked)" : ""}
                </p>
              )}
            </div>
            <select
              value={field.type}
              onChange={(e) =>
                onChange(
                  fields.map((item, i) =>
                    i === idx ? { ...item, type: e.target.value as "text" | "number" } : item
                  )
                )
              }
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-3"
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
            </select>
            <label className="flex items-center gap-1.5 text-xs text-slate-700 sm:col-span-2">
              <input
                type="checkbox"
                checked={field.required}
                onChange={(e) =>
                  onChange(
                    fields.map((item, i) => (i === idx ? { ...item, required: e.target.checked } : item))
                  )
                }
              />
              Required
            </label>
            <button
              type="button"
              onClick={() => onChange(fields.filter((_, i) => i !== idx))}
              className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-red-600 sm:col-span-1"
              aria-label="Remove field"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
