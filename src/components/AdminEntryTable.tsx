'use client'

import { Select } from '@base-ui/react/select'
import { flexRender, useTable } from '@tanstack/react-table'
import { ChevronDown } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useAction } from 'next-safe-action/hooks'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { AdminEntryExpandedRow } from '@/components/AdminEntryExpandedRow'
import { adminEntryTableFeatures } from '@/components/adminEntryTableFeatures'
import {
  getAdminEntryTableColumns,
  toDateRangeFilter,
  toMultiSelectFilter
} from '@/components/AdminEntryTableColumns'
import { ApproveModal } from '@/components/ApproveModal'
import { DenyModal } from '@/components/DenyModal'
import { DeleteOldArchivedModal } from '@/components/DeleteOldArchivedModal'
import { ItemForm } from '@/components/ItemForm'
import { MileageForm } from '@/components/MileageForm'
import { PayModal } from '@/components/PayModal'
import { PreviewModal } from '@/components/PreviewModal'
import { useSettings } from '@/components/SettingsProvider'
import { Button } from '@/components/ui/Button'
import { Tag } from '@/components/ui/Tag'
import type { AdminEntries } from '@/data/getAdminEntries'
import { archiveEntriesAction } from '@/lib/actions/archiveEntries'
import {
  clearIncomesRegisterMarkAction,
  incomesRegisterReportAction
} from '@/lib/actions/incomesRegisterReport'
import { resetEntriesAction } from '@/lib/actions/resetEntries'
import { sendToNocfoAction, syncNocfoAction, syncNocfoOnOpenAction } from '@/lib/actions/syncNocfo'
import { updateItemAction } from '@/lib/actions/updateItem'
import { updateMileageAction } from '@/lib/actions/updateMileage'
import type { FormItemWithAttachments, FormMileage, ItemWithAttachments, Mileage } from '@/db/types'
import {
  formatEntryForClipboard,
  isOldArchived,
  PAGE_SIZES,
  STATUS_COLORS
} from '@/utils/admin-entry-utils'
import { matchesSearch } from '@/utils/entry-search'
import { calculateFormEntriesTotal } from '@/utils/entry-total-utils'
import { isEntryItem, isEntryMileage } from '@/utils/entry-utils'
import { inputClass } from '@/utils/form-styles'
import type { PreviewState } from '@/utils/preview-utils'

const DEFAULT_COLUMN_FILTERS: Array<{ id: string; value: unknown }> = [
  { id: 'submissionDate', value: {} },
  { id: 'name', value: [] },
  { id: 'status', value: [] },
  { id: 'archived', value: ['active'] }
]

function download(filename: string, xml: string) {
  const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: filename })
  link.click()
  URL.revokeObjectURL(url)
}

const DEFAULT_SORTING = [{ id: 'submissionDate', desc: true }]

export function AdminEntryTable({
  entries,
  oldArchivedCutoff,
  nocfoEnabled,
  nocfoDocumentsUrl,
  incomesRegisterEnabled
}: {
  entries: AdminEntries
  oldArchivedCutoff: string
  nocfoEnabled: boolean
  nocfoDocumentsUrl: string | null
  incomesRegisterEnabled: boolean
}) {
  const t = useTranslations('AdminEntryTable')
  const locale = useLocale()
  const { accounts, mileageRate } = useSettings()

  const [columnFilters, setColumnFilters] =
    useState<Array<{ id: string; value: unknown }>>(DEFAULT_COLUMN_FILTERS)
  const [search, setSearch] = useState('')
  const [sorting, setSorting] = useState<Array<{ id: string; desc: boolean }>>(DEFAULT_SORTING)
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [expandedIds, setExpandedIds] = useState<Partial<Record<string, boolean>>>({})

  const [selectedRowKeys, setSelectedRowKeys] = useState<Array<React.Key>>([])
  const [approveModalVisible, setApproveModalVisible] = useState(false)
  const [denyModalVisible, setDenyModalVisible] = useState(false)
  const [payModalVisible, setPayModalVisible] = useState(false)
  const [deleteOldArchivedModalVisible, setDeleteOldArchivedModalVisible] = useState(false)
  const [modalEntryIds, setModalEntryIds] = useState<Array<string>>([])
  const [editState, setEditState] = useState<ItemWithAttachments | Mileage | null>(null)
  const [previewState, setPreviewState] = useState<PreviewState | null>(null)

  // The message of the last failed action, such as a change NoCFO refused
  const [actionError, setActionError] = useState<string | null>(null)
  const onError = ({ error }: { error: { serverError?: string } }) =>
    setActionError(error.serverError ?? null)
  const onDone = () => {
    setActionError(null)
    setSelectedRowKeys([])
  }

  const { execute: syncNocfo, status: syncStatus } = useAction(syncNocfoAction, {
    onSuccess: onDone,
    onError
  })
  // Paid comes from NoCFO, so it is fetched when the page opens, not only from the button
  const { execute: syncOnOpen } = useAction(syncNocfoOnOpenAction)
  const syncedOnOpen = useRef(false)
  useEffect(() => {
    if (nocfoEnabled && !syncedOnOpen.current) {
      syncedOnOpen.current = true
      syncOnOpen()
    }
  }, [nocfoEnabled, syncOnOpen])
  const { execute: sendToNocfo, status: sendStatus } = useAction(sendToNocfoAction, {
    onSuccess: onDone,
    onError
  })
  const { execute: incomesRegisterReport, status: incomesRegisterStatus } = useAction(
    incomesRegisterReportAction,
    {
      onSuccess: ({ data }) => {
        data.files.forEach((file) => download(file.filename, file.xml))
        onDone()
      },
      onError
    }
  )
  const { execute: clearIncomesRegisterMark, status: clearMarkStatus } = useAction(
    clearIncomesRegisterMarkAction,
    { onSuccess: onDone, onError }
  )
  const { execute: archiveEntries, status: archiveStatus } = useAction(archiveEntriesAction, {
    onSuccess: onDone,
    onError
  })
  const { execute: resetEntries, status: resetStatus } = useAction(resetEntriesAction, {
    onSuccess: onDone,
    onError
  })
  const closeEdit = () => {
    setActionError(null)
    setEditState(null)
  }
  const failEdit: typeof onError = (args) => {
    onError(args)
    setEditState(null)
  }
  const { execute: updateItem, status: updateItemStatus } = useAction(updateItemAction, {
    onSuccess: closeEdit,
    onError: failEdit
  })
  const { execute: updateMileage, status: updateMileageStatus } = useAction(updateMileageAction, {
    onSuccess: closeEdit,
    onError: failEdit
  })

  const tableData = useMemo(
    () =>
      entries.map((entry) => ({
        ...entry,
        key: entry.id,
        total: calculateFormEntriesTotal(entry.items, entry.mileages, mileageRate)
      })),
    [entries, mileageRate]
  )
  // A payment on the bank statement may be of any entry, so a search ignores the filters
  const isSearching = search.trim() !== ''
  const shownData = useMemo(
    () => (isSearching ? tableData.filter((e) => matchesSearch(e, search)) : tableData),
    [tableData, isSearching, search]
  )
  // Archived ones are done with; the rest should be reported before they are archived
  const unreported = tableData.filter(
    (e) =>
      e.status === 'paid' && !e.archived && e.mileages.length > 0 && e.incomesRegisterDate === null
  )
  const toBeDeleted = useMemo(
    () => entries.filter((e) => isOldArchived(e, oldArchivedCutoff)).length,
    [entries, oldArchivedCutoff]
  )

  const getStatusColor = useCallback(
    (status: keyof typeof STATUS_COLORS) => STATUS_COLORS[status],
    []
  )
  const getStatusText = useCallback(
    (status: keyof typeof STATUS_COLORS) => t(`status.${status}`),
    [t]
  )
  const getTargetIds = (ids?: Array<string>) => ids ?? selectedRowKeys.map(String)

  const handleItemUpdate = (itemData: FormItemWithAttachments) => {
    if (!editState || !editState.id) {
      return
    }
    updateItem({
      id: editState.id,
      locale,
      ...itemData
    })
  }
  const handleMileageUpdate = (mileageData: FormMileage) => {
    if (!editState || !editState.id) {
      return
    }
    updateMileage({
      id: editState.id,
      locale,
      ...mileageData
    })
  }
  const closePreview = () => setPreviewState(null)
  const handleApprove = (ids?: Array<string>) => {
    setModalEntryIds(getTargetIds(ids))
    setApproveModalVisible(true)
  }
  const handleDeny = (ids?: Array<string>) => {
    setModalEntryIds(getTargetIds(ids))
    setDenyModalVisible(true)
  }
  const handlePay = (ids?: Array<string>) => {
    setModalEntryIds(getTargetIds(ids))
    setPayModalVisible(true)
  }
  const handleArchive = (ids?: Array<string>) => archiveEntries({ ids: getTargetIds(ids), locale })
  const handleReset = (ids?: Array<string>) => resetEntries({ ids: getTargetIds(ids), locale })
  const handleCopyClipboardText = () => {
    const lines = tableData
      .filter((e) => selectedRowKeys.includes(e.id))
      .map((entry) => formatEntryForClipboard(entry, accounts))
    void navigator.clipboard.writeText(lines.join('\n'))
  }

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }, [])

  const rowSelectionState = useMemo(
    (): Record<string, true> =>
      Object.fromEntries(selectedRowKeys.map((k): [string, true] => [String(k), true])),
    [selectedRowKeys]
  )

  const uniqueNames = useMemo(
    () => [...new Set(tableData.map((e) => e.name))].toSorted(),
    [tableData]
  )

  const hasFilters = columnFilters.some((f) => {
    if (f.id === 'submissionDate') {
      const v = toDateRangeFilter(f.value)
      return Boolean(v.start || v.end)
    }
    const value = toMultiSelectFilter(f.value)
    if (f.id === 'name') {
      return value.length > 0
    }
    if (f.id === 'status') {
      return value.length > 0
    }
    if (f.id === 'archived') {
      return value.length !== 1 || value[0] !== 'active'
    }
    return false
  })

  const hasSorting = sorting.some((s) => s.id !== 'submissionDate' || !s.desc)

  const clearFilters = useCallback(() => {
    setSorting(DEFAULT_SORTING)
    setColumnFilters(DEFAULT_COLUMN_FILTERS)
  }, [])

  const columns = useMemo(
    () =>
      getAdminEntryTableColumns({
        t,
        toggleExpand,
        expandedIds,
        getStatusColor,
        getStatusText,
        uniqueNames,
        hasFiltersOrSorting: hasFilters || hasSorting,
        onClearFilters: clearFilters
      }),
    [
      t,
      toggleExpand,
      expandedIds,
      getStatusColor,
      getStatusText,
      uniqueNames,
      hasFilters,
      hasSorting,
      clearFilters
    ]
  )

  const table = useTable({
    features: adminEntryTableFeatures,
    data: shownData,
    columns,
    getRowId: (row) => row.id,
    state: {
      columnFilters: isSearching ? [] : columnFilters,
      sorting,
      pagination,
      rowSelection: rowSelectionState
    },
    onColumnFiltersChange: (updater) => {
      setColumnFilters(updater)
      setPagination((prev) => ({ ...prev, pageIndex: 0 }))
    },
    onSortingChange: (updater) => setSorting(updater),
    onPaginationChange: (updater) => setPagination(updater),
    onRowSelectionChange: (updater) => {
      const next = typeof updater === 'function' ? updater(rowSelectionState) : updater
      setSelectedRowKeys(Object.keys(next).filter((k) => next[k]))
    },
    enableRowSelection: (row) => {
      if (selectedRowKeys.length === 0) {
        return true
      }
      const statuses = [
        ...new Set(tableData.filter((e) => selectedRowKeys.includes(e.key)).map((e) => e.status))
      ]
      return statuses.includes(row.original.status)
    }
  })

  const selectedEntries = tableData.filter((e) => selectedRowKeys.includes(e.key))
  const selectedStatuses = [...new Set(selectedEntries.map((e) => e.status))]
  const selectedStatus = selectedStatuses.length === 1 ? selectedStatuses[0] : null
  const allSelectedPaid = selectedStatus === 'paid'
  const allSelectedSubmitted = selectedStatus === 'submitted'
  const allSelectedApproved = selectedStatus === 'approved'
  const allSelectedDenied = selectedStatus === 'denied'
  const noneArchived = selectedEntries.every((e) => !e.archived)
  const allSelectedSameStatus = selectedStatuses.length === 1
  // An entry with a NoCFO voucher turns paid when its payment is linked there
  const nonePaidInNocfo = !nocfoEnabled || selectedEntries.every((e) => e.nocfoVoucherId === null)

  const modalEntries = tableData.filter((e) => modalEntryIds.includes(e.id))
  const pageRows = table.getRowModel().rows
  const totalRows = table.getSortedRowModel().rows.length
  const pageCount = table.getPageCount()
  const safePage = pagination.pageIndex
  const start = safePage * pagination.pageSize

  return (
    <>
      <ApproveModal
        visible={approveModalVisible}
        onCancel={() => setApproveModalVisible(false)}
        entryIds={modalEntryIds}
        onSuccess={() => {
          setApproveModalVisible(false)
          setSelectedRowKeys([])
        }}
      />

      <DenyModal
        visible={denyModalVisible}
        onCancel={() => setDenyModalVisible(false)}
        entryIds={modalEntryIds}
        onSuccess={() => {
          setDenyModalVisible(false)
          onDone()
        }}
      />

      <PayModal
        visible={payModalVisible}
        onCancel={() => setPayModalVisible(false)}
        entryIds={modalEntryIds}
        entry={modalEntries.length === 1 ? modalEntries[0] : null}
        manual={!nocfoEnabled || modalEntries.every((e) => e.nocfoVoucherId === null)}
        onSuccess={() => {
          setPayModalVisible(false)
          setSelectedRowKeys([])
        }}
      />

      <DeleteOldArchivedModal
        visible={deleteOldArchivedModalVisible}
        onCancel={() => setDeleteOldArchivedModalVisible(false)}
        onSuccess={() => {
          setDeleteOldArchivedModalVisible(false)
          setSelectedRowKeys([])
        }}
      />

      <ItemForm
        visible={isEntryItem(editState)}
        onOk={handleItemUpdate}
        onCancel={() => setEditState(null)}
        editData={isEntryItem(editState) ? editState : null}
        submittingStatus={updateItemStatus}
      />

      <MileageForm
        visible={isEntryMileage(editState)}
        onOk={handleMileageUpdate}
        onCancel={() => setEditState(null)}
        editData={isEntryMileage(editState) ? editState : null}
        submittingStatus={updateMileageStatus}
      />

      <PreviewModal previewState={previewState} closePreview={closePreview} />

      <div className="space-y-4">
        <div className="flex min-h-12 items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPagination((prev) => ({ ...prev, pageIndex: 0 }))
              }}
              placeholder={t('search')}
              aria-label={t('search')}
              className={`${inputClass} max-w-64`}
            />
            {selectedRowKeys.length > 0 && (
              <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
                <span>
                  <strong>{selectedRowKeys.length}</strong>{' '}
                  {t('selection.entries_selected', {
                    entries: selectedRowKeys.length
                  })}
                  {selectedStatus && (
                    <span className="ml-2">
                      {`(${t('selection.status')}: `}
                      <Tag color={getStatusColor(selectedStatus)}>
                        {t(`status.${selectedStatus}`)}
                      </Tag>
                      {')'}
                    </span>
                  )}
                  {!allSelectedSameStatus && (
                    <span className="ml-2 text-orange-600">{`(${t('selection.mixed_statuses')})`}</span>
                  )}
                </span>
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {allSelectedSubmitted && noneArchived && (
              <Button
                variant="primary"
                onClick={() => handleApprove()}
                disabled={selectedRowKeys.length === 0}
              >
                {t('bulk_actions.approve_selected')}
              </Button>
            )}
            {allSelectedSubmitted && noneArchived && (
              <Button
                variant="secondary"
                onClick={() => handleDeny()}
                disabled={selectedRowKeys.length === 0}
              >
                {t('bulk_actions.deny_selected')}
              </Button>
            )}
            {allSelectedApproved && noneArchived && nonePaidInNocfo && (
              <Button
                variant="secondary"
                onClick={() => handlePay()}
                disabled={selectedRowKeys.length === 0}
              >
                {t('bulk_actions.mark_as_paid')}
              </Button>
            )}
            {(allSelectedApproved || allSelectedDenied || allSelectedPaid) && noneArchived && (
              <Button
                variant="secondary"
                onClick={() => handleReset()}
                disabled={selectedRowKeys.length === 0}
                actionStatus={resetStatus}
              >
                {t('bulk_actions.reset_selected')}
              </Button>
            )}
            {(allSelectedDenied || allSelectedPaid) && noneArchived && (
              <Button
                variant="danger"
                type="button"
                onClick={() => handleArchive()}
                disabled={selectedRowKeys.length === 0}
                actionStatus={archiveStatus}
              >
                {t('bulk_actions.archive_selected')}
              </Button>
            )}
            {selectedRowKeys.length > 0 && (
              <Button variant="secondary" type="button" onClick={handleCopyClipboardText}>
                {t('bulk_actions.copy_clipboard_text')}
              </Button>
            )}
            {incomesRegisterEnabled &&
              allSelectedPaid &&
              selectedEntries.every(
                (e) => e.mileages.length > 0 && e.incomesRegisterDate === null
              ) && (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => incomesRegisterReport({ ids: getTargetIds(), locale })}
                  actionStatus={incomesRegisterStatus}
                >
                  {t('bulk_actions.incomes_register')}
                </Button>
              )}
            {incomesRegisterEnabled && unreported.length > 0 && selectedRowKeys.length === 0 && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => setSelectedRowKeys(unreported.map((e) => e.id))}
              >
                {t('bulk_actions.select_unreported', { count: String(unreported.length) })}
              </Button>
            )}
            {nocfoEnabled && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => syncNocfo({ locale })}
                actionStatus={syncStatus}
              >
                {t('bulk_actions.sync_nocfo')}
              </Button>
            )}
            {toBeDeleted > 0 && (
              <Button
                variant="danger"
                type="button"
                onClick={() => setDeleteOldArchivedModalVisible(true)}
              >
                {t('bulk_actions.remove_old_archived', {
                  count: String(toBeDeleted)
                })}
              </Button>
            )}
          </div>
        </div>

        {actionError && (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {actionError}
          </div>
        )}

        <div
          className="overflow-x-auto rounded bg-white p-1.5 shadow"
          style={{ minWidth: '900px' }}
        >
          <table className="w-full border-collapse">
            <thead className="bg-gray-50">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      className="border-b border-gray-200 px-3 py-2 text-left text-xs font-medium tracking-wider text-gray-600 uppercase"
                      style={{
                        width: header.column.getSize() ?? undefined
                      }}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-3 py-8 text-center text-gray-500">
                    {t('table_pagination.no_data_available')}
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const isExpanded = !!expandedIds[row.original.id]
                  return (
                    <Fragment key={row.id}>
                      <tr className="hover:bg-gray-50" data-row-key={row.original.id}>
                        {row.getAllCells().map((cell) => (
                          <td
                            key={cell.id}
                            className="border-b border-gray-100 px-3 py-2 text-sm text-gray-900"
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={columns.length} className="bg-gray-50/50 p-3">
                            <AdminEntryExpandedRow
                              record={row.original}
                              onApprove={handleApprove}
                              onDeny={handleDeny}
                              onPay={handlePay}
                              onReset={handleReset}
                              onArchive={handleArchive}
                              archiveStatus={archiveStatus}
                              resetStatus={resetStatus}
                              nocfoEnabled={nocfoEnabled}
                              nocfoDocumentsUrl={nocfoDocumentsUrl}
                              onClearIncomesRegisterMark={(id) => clearIncomesRegisterMark({ id })}
                              clearMarkStatus={clearMarkStatus}
                              onSendToNocfo={(ids) => sendToNocfo({ ids, locale })}
                              sendStatus={sendStatus}
                              onActionError={setActionError}
                              setEditState={setEditState}
                              setPreviewState={setPreviewState}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })
              )}
            </tbody>
          </table>

          {totalRows > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm text-gray-700">
                {start + 1}
                {'-'}
                {Math.min(start + pagination.pageSize, totalRows)}
                {' / '}
                {totalRows}
              </div>
              <div className="flex items-center gap-2">
                <Select.Root
                  value={String(pagination.pageSize)}
                  onValueChange={(v) => {
                    if (v !== null) {
                      table.setPageSize(Number(v))
                      table.setPageIndex(0)
                    }
                  }}
                  items={PAGE_SIZES.map((size) => ({
                    value: String(size),
                    label: `${size} ${t('table_pagination.per_page')}`
                  }))}
                >
                  <Select.Trigger
                    className="flex h-8 min-w-20 cursor-pointer items-center justify-between gap-2 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs text-gray-700 focus-visible:ring-2 focus-visible:ring-gray-500 focus-visible:ring-offset-2 focus-visible:outline-none"
                    aria-label={t('table_pagination.per_page')}
                  >
                    <Select.Value
                      className="min-w-0"
                      placeholder={t('table_pagination.per_page')}
                    />
                    <Select.Icon className="shrink-0">
                      <ChevronDown className="h-3.5 w-3" aria-hidden />
                    </Select.Icon>
                  </Select.Trigger>
                  <Select.Portal container={typeof document !== 'undefined' ? document.body : null}>
                    <Select.Positioner sideOffset={4} positionMethod="fixed" className="z-110">
                      <Select.Popup className="z-110 max-h-75 overflow-auto rounded-md border border-gray-200 bg-white shadow-lg">
                        <Select.List>
                          {PAGE_SIZES.map((size) => (
                            <Select.Item
                              key={size}
                              value={String(size)}
                              className="w-full cursor-pointer px-3 py-2 text-left text-xs data-highlighted:bg-gray-100 data-selected:bg-blue-50 data-selected:text-blue-600"
                            >
                              <Select.ItemText>
                                {size} {t('table_pagination.per_page')}
                              </Select.ItemText>
                            </Select.Item>
                          ))}
                        </Select.List>
                      </Select.Popup>
                    </Select.Positioner>
                  </Select.Portal>
                </Select.Root>
                <Button
                  variant="secondary"
                  size="small"
                  type="button"
                  onClick={() => table.previousPage()}
                  disabled={!table.getCanPreviousPage()}
                >
                  {t('table_pagination.previous')}
                </Button>
                <span className="text-sm text-gray-700">
                  {t('table_pagination.page')} {safePage + 1} {t('table_pagination.of')} {pageCount}
                </span>
                <Button
                  variant="secondary"
                  size="small"
                  type="button"
                  onClick={() => table.nextPage()}
                  disabled={!table.getCanNextPage()}
                >
                  {t('table_pagination.next')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
