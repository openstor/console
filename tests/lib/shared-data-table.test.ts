import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Window } from "happy-dom"
import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table"
import { RiCheckLine, RiSubtractLine } from "@remixicon/react"
import ts from "typescript"
import type { DataTable as DataTableComponent } from "../../components/data-table/data-table"

const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`
const dom = `import { createElement as h } from "${import.meta.resolve("react")}";`
const tags = {
  Table: "table",
  TableHeader: "thead",
  TableBody: "tbody",
  TableRow: "tr",
  TableHead: "th",
  TableCell: "td",
}
const dataTableMocks: Record<string, string> = {
  "react-i18next": "export const useTranslation = () => ({ t: (key) => key });",
  "@remixicon/react":
    "export const RiArrowUpDownLine = () => null, RiArrowUpSLine = () => null, RiArrowDownSLine = () => null;",
  "@/components/ui/table":
    dom +
    Object.entries(tags)
      .map(([name, tag]) => `export const ${name} = (props) => h("${tag}", props);`)
      .join("\n"),
  "@/components/ui/button": dom + 'export const Button = ({variant, ...props}) => h("button", props);',
  "@/components/ui/spinner": dom + 'export const Spinner = () => h("span", {"aria-hidden": true});',
  "@/components/ui/scroll-area": dom + 'export const ScrollArea = (props) => h("div", props);',
  "@/components/empty-state":
    dom +
    'export const EmptyState = ({title, description, children}) => h("div", null, h("h2", null, title), h("p", null, description), children);',
  "@/lib/utils": 'export const cn = (...values) => values.filter(Boolean).join(" ");',
}

function transpile(relativePath: string, mocks: Record<string, string>) {
  return ts
    .transpileModule(readFileSync(new URL(relativePath, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    })
    .outputText.replace(/from "([^"]+)"/g, (_, specifier: string) => {
      const resolved = mocks[specifier]
        ? `data:text/javascript,${encodeURIComponent(mocks[specifier])}`
        : import.meta.resolve(specifier)
      return `from "${resolved}"`
    })
}

const { DataTable } = (await import(
  moduleUrl(transpile("../../components/data-table/data-table.tsx", dataTableMocks))
)) as { DataTable: typeof DataTableComponent }

type Row = { name: string; owner: string; region: string }
type Options = Omit<React.ComponentProps<typeof DataTableComponent<Row>>, "table"> & {
  data?: Row[]
  columns?: ColumnDef<Row>[]
  sorting?: SortingState
  enableSorting?: boolean
}
const data = [{ name: "alpha", owner: "alice", region: "local" }]
const columns: ColumnDef<Row>[] = [
  { accessorKey: "name", header: "Name" },
  { accessorKey: "owner", header: "Owner" },
  { accessorKey: "region", header: "Region" },
  { id: "actions", header: "Actions" },
]

function Table({
  data: rows = data,
  columns: definitions = columns,
  sorting = [],
  enableSorting = true,
  ...props
}: Options) {
  // eslint-disable-next-line react-hooks/incompatible-library -- run the actual table API without React Compiler
  const table = useReactTable({
    data: rows,
    columns: definitions,
    state: { sorting },
    enableSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })
  return React.createElement(DataTable<Row>, { table, ...props })
}

function renderTable(props: Options = {}) {
  const browser = new Window()
  browser.document.body.innerHTML = renderToStaticMarkup(React.createElement(Table, props))
  return browser
}

test("aria-sort marks only the primary sorted column and omits unsorted headers", (t) => {
  const browser = renderTable({
    sorting: [
      { id: "name", desc: false },
      { id: "owner", desc: true },
    ],
  })
  t.after(() => browser.happyDOM.close())
  const headers = Array.from(browser.document.querySelectorAll("th"))
  assert.equal(headers[0].getAttribute("aria-sort"), "ascending")
  assert.equal(headers[1].getAttribute("aria-sort"), null, "secondary sorts must not set aria-sort")
  assert.equal(headers[2].getAttribute("aria-sort"), null, "unsorted headers must not announce none")
  assert.equal(headers[3].getAttribute("aria-sort"), null)
  assert.equal(browser.document.querySelectorAll("th button").length, 3)
})

test("sort controls follow the table column getCanSort contract", (t) => {
  const browser = renderTable({ enableSorting: false })
  t.after(() => browser.happyDOM.close())
  assert.equal(browser.document.querySelectorAll("th button").length, 0)
  assert.ok(Array.from(browser.document.querySelectorAll("th")).some((header) => header.textContent === "Name"))
})

test("placeholder headers never receive aria-sort even for the primary sorted column", (t) => {
  const groupedColumns: ColumnDef<Row>[] = [
    {
      id: "details",
      header: "Details",
      columns: [{ accessorKey: "name", header: "Name" }],
    },
    { accessorKey: "owner", header: "Owner" },
  ]
  const browser = renderTable({ columns: groupedColumns, sorting: [{ id: "owner", desc: true }] })
  t.after(() => browser.happyDOM.close())
  const headers = Array.from(browser.document.querySelectorAll("th"))
  const placeholders = headers.filter((header) => header.textContent === "")
  assert.ok(placeholders.length > 0)
  for (const placeholder of placeholders) assert.equal(placeholder.getAttribute("aria-sort"), null)
  const sortedHeaders = headers.filter((header) => header.hasAttribute("aria-sort"))
  assert.equal(sortedHeaders.length, 1)
  assert.equal(sortedHeaders[0].textContent, "Owner")
  assert.equal(sortedHeaders[0].getAttribute("aria-sort"), "descending")
})

test("an optional table caption is available to assistive technology", (t) => {
  const browser = renderTable({ caption: "Object versions" })
  t.after(() => browser.happyDOM.close())
  const caption = browser.document.querySelector("table > caption")
  assert.equal(caption?.textContent, "Object versions")
  assert.equal(caption?.className, "sr-only")
})

test("alert dialog content stays within small viewports and scrolls internally", () => {
  const source = readFileSync(new URL("../../components/ui/alert-dialog.tsx", import.meta.url), "utf8")
  for (const token of ["max-h-[calc(100dvh-2rem)]", "w-[calc(100%-2rem)]", "overflow-y-auto", "overscroll-contain"]) {
    assert.ok(source.includes(token), `Missing alert dialog viewport constraint: ${token}`)
  }
  assert.doesNotMatch(source, /group\/alert-dialog-content[^"\n]*\bw-full\b/)
})

test("checkbox renders the subtract icon for an indeterminate selection", () => {
  const checkboxMocks = {
    "@/lib/utils": 'export const cn = (...values) => values.filter(Boolean).join(" ");',
  }
  return import(moduleUrl(transpile("../../components/ui/checkbox.tsx", checkboxMocks))).then(({ Checkbox }) => {
    const html = renderToStaticMarkup(
      React.createElement(Checkbox, { checked: false, indeterminate: true, "aria-label": "Select all" }),
    )
    const check = renderToStaticMarkup(React.createElement(RiCheckLine))
    const subtract = renderToStaticMarkup(React.createElement(RiSubtractLine))
    assert.ok(html.includes(subtract), "Indeterminate checkbox must use RiSubtractLine")
    assert.ok(!html.includes(check), "Indeterminate checkbox must not use the checked icon")
  })
})

test("select-all header receives the partial-page selection state", () => {
  const source = readFileSync(new URL("../../hooks/use-data-table.tsx", import.meta.url), "utf8")
  assert.match(source, /indeterminate=\{table\.getIsSomePageRowsSelected\(\)\}/)
})
