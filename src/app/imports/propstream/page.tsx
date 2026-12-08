"use client";

import { useState } from "react";

export default function PropStreamImport() {
  const [file, setFile] = useState<File | null>(null);
  const [county, setCounty] = useState("WASHTENAW");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;

    setLoading(true);
    setResult(null);

    const formData = new FormData();
    formData.append("file", file);
    formData.append("county", county);

    try {
      const res = await fetch("/api/imports/propstream", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      setResult(data);
    } catch (err) {
      setResult({ error: String(err) });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-xl">
      <a href="/" className="text-blue-600 hover:underline text-sm">&larr; Dashboard</a>
      <h1 className="text-2xl font-bold mt-4 mb-6">Import PropStream CSV</h1>

      <form onSubmit={handleSubmit} className="bg-white border rounded-lg p-6 space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">County (fallback)</label>
          <select
            value={county}
            onChange={(e) => setCounty(e.target.value)}
            className="w-full border rounded px-3 py-2 text-sm"
          >
            <option value="WASHTENAW">Washtenaw</option>
            <option value="OAKLAND">Oakland</option>
            <option value="LIVINGSTON">Livingston</option>
          </select>
          <p className="text-xs text-gray-500 mt-1">
            Used only if the CSV has no County column. If the file includes one
            (e.g. a PropWire export for any state/county), that value is used instead.
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">CSV File</label>
          <input
            type="file"
            accept=".csv"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="w-full border rounded px-3 py-2 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={!file || loading}
          className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded text-sm font-medium disabled:opacity-50"
        >
          {loading ? "Importing..." : "Import"}
        </button>
      </form>

      {result && (
        <div className="mt-4 bg-gray-50 border rounded-lg p-4 text-sm">
          <pre className="whitespace-pre-wrap">{JSON.stringify(result, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
