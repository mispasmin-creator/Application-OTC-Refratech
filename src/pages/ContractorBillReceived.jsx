import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileCheck2, Loader2, Search, Upload, X } from 'lucide-react';
import { serialFetch } from '../lib/serialFetch';
import TableCellValue from '../components/TableCell';
import ActionButtons from '../components/ActionButtons';
import { filterRowsByFirmAccess } from '../lib/accessControl';

const SCRIPT_URL = import.meta.env.VITE_APPSCRIPT_URL;
const SHEET_NAME = 'Contractor Bill Received';
const SOURCE_SHEET_NAME = 'FMS';

const clean = (value) => (value == null ? '' : value.toString().trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
const hasValue = (row, index) => index !== -1 && row[index] != null && row[index].toString().trim() !== '';

const ContractorBillReceived = () => {
  const [activeTab, setActiveTab] = useState('pending');
  const [headers, setHeaders] = useState([]);
  const [rows, setRows] = useState([]);
  const [fetching, setFetching] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [message, setMessage] = useState({ type: '', text: '' });
  const [selectedItem, setSelectedItem] = useState(null);
  const [modalStep, setModalStep] = useState('bill');
  const [billFiles, setBillFiles] = useState([null, null, null]);
  const [submitting, setSubmitting] = useState(false);

  const findIndex = (names, fallback = -1) => {
    const aliases = names.map(clean);
    let index = headers.findIndex((header) => aliases.includes(clean(header)));
    if (index !== -1) return index;
    index = headers.findIndex((header) => aliases.some((alias) => clean(header).includes(alias)));
    return index === -1 ? fallback : index;
  };

  const indices = useMemo(() => ({
    application: findIndex(['Application Number', 'Application No.', 'Appliction No.'], 1),
    typeOfWork: findIndex(['Type Of Work']),
    billReceived: findIndex(['Bill Received', 'Contractor Bill Received', 'Bill Received Date', 'Actual 1']),
    billCopy1: findIndex(['Bill Copy 1', 'Contractor Bill Copy 1', 'Bill 1']),
    billCopy2: findIndex(['Bill Copy 2', 'Contractor Bill Copy 2', 'Bill 2']),
    billCopy3: findIndex(['Bill Copy 3', 'Contractor Bill Copy 3', 'Bill 3']),
    tallyEntry: findIndex(['Tally Entry', 'Tally Entry Date', 'Tally Entry Done', 'Actual 2']),
  }), [headers]);

  const fetchData = async () => {
    setFetching(true);
    setMessage({ type: '', text: '' });
    try {
      const [sourceResponse, billResponse] = await Promise.all([
        serialFetch(`${SCRIPT_URL}?sheet=${encodeURIComponent(SOURCE_SHEET_NAME)}`).then((response) => response.json()),
        serialFetch(`${SCRIPT_URL}?sheet=${encodeURIComponent(SHEET_NAME)}`).then((response) => response.json()),
      ]);
      if (!sourceResponse.success || !sourceResponse.data?.length) throw new Error(sourceResponse.error || 'Failed to fetch FMS data');
      if (!billResponse.success || !billResponse.data?.length) throw new Error(billResponse.error || `Sheet "${SHEET_NAME}" was not found or has no header row.`);

      const sourceHeaderRow = sourceResponse.data.length > 5 && sourceResponse.data[5].some((h) => clean(h) === 'typeofwork') ? 5 : 0;
      const targetHeaderRow = billResponse.data.length > 5 && billResponse.data[5].some((h) => clean(h) === 'typeofwork') ? 5 : 0;
      const sourceHeaders = sourceResponse.data[sourceHeaderRow] || [];
      const detectedHeaders = billResponse.data[targetHeaderRow] || [];
      const sourceRows = sourceResponse.data.slice(sourceHeaderRow + 1).filter((row) => row.some((cell) => cell != null && cell.toString().trim() !== ''));
      const targetRows = billResponse.data.slice(targetHeaderRow + 1).filter((row) => row.some((cell) => cell != null && cell.toString().trim() !== ''));
      const sourceTypeIndex = sourceHeaders.findIndex((header) => clean(header) === 'typeofwork');
      const sourceApplicationIndex = sourceHeaders.findIndex((header) => ['applicationnumber', 'applicationno'].includes(clean(header)));
      const sourceSerialIndex = sourceHeaders.findIndex((header) => clean(header) === 'serialnumber');
      const sourcePoActualIndex = sourceHeaders.findIndex((header) => clean(header) === 'actual1');
      const targetApplicationIndex = detectedHeaders.findIndex((header) => ['applicationnumber', 'applicationno'].includes(clean(header)));
      const targetSerialIndex = detectedHeaders.findIndex((header) => clean(header) === 'serialnumber');
      const keyFor = (row, applicationIndex, serialIndex) => `${row[applicationIndex] || ''}::${row[serialIndex] || ''}`.trim().toLowerCase();
      const existingKeys = new Set(targetRows.map((row) => keyFor(row, targetApplicationIndex, targetSerialIndex)));

      for (const sourceRow of sourceRows) {
        if (clean(sourceRow[sourceTypeIndex]) !== 'fullapplication' || !hasValue(sourceRow, sourcePoActualIndex)) continue;
        const key = keyFor(sourceRow, sourceApplicationIndex, sourceSerialIndex);
        if (!key || existingKeys.has(key)) continue;
        const newRow = new Array(detectedHeaders.length).fill('');
        const manualWorkflowColumns = new Set(['planned1', 'actual1', 'timedelay1', 'planned2', 'actual2', 'timedelay2']);
        detectedHeaders.forEach((header, targetIndex) => {
          if (manualWorkflowColumns.has(clean(header))) return;
          const sourceIndex = sourceHeaders.findIndex((sourceHeader) => clean(sourceHeader) === clean(header));
          if (sourceIndex !== -1) newRow[targetIndex] = sourceRow[sourceIndex] || '';
        });
        const params = new URLSearchParams();
        params.append('sheetName', SHEET_NAME);
        params.append('action', 'insert');
        params.append('rowData', JSON.stringify(newRow));
        const inserted = await serialFetch(SCRIPT_URL, { method: 'POST', body: params }).then((response) => response.json());
        if (!inserted.success) throw new Error(inserted.error || `Unable to sync ${SHEET_NAME} row.`);
        existingKeys.add(key);
      }

      const refreshed = await serialFetch(`${SCRIPT_URL}?sheet=${encodeURIComponent(SHEET_NAME)}`).then((response) => response.json());
      const refreshedData = refreshed.data || billResponse.data;
      const refreshedHeaderRow = refreshedData.length > 5 && refreshedData[5].some((h) => clean(h) === 'typeofwork') ? 5 : targetHeaderRow;
      const finalHeaders = refreshedData[refreshedHeaderRow] || detectedHeaders;
      const dataRows = refreshedData.slice(refreshedHeaderRow + 1)
        .map((row, idx) => ({ rowData: row, originalIndex: idx + refreshedHeaderRow + 2 }))
        .filter(({ rowData }) => rowData.some((cell) => cell != null && cell.toString().trim() !== ''));
      setHeaders(finalHeaders);
      setRows(filterRowsByFirmAccess(dataRows, finalHeaders, '/contractor-bill-received'));
    } catch (error) {
      console.error('Contractor bill fetch error:', error);
      setRows([]);
      setMessage({ type: 'error', text: error.message || 'Error fetching Contractor Bill Received records.' });
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => { fetchData(); }, []);

  const fullApplicationRows = rows.filter(({ rowData }) => clean(rowData[indices.typeOfWork]) === 'fullapplication');
  const pendingRows = fullApplicationRows.filter(({ rowData }) => !hasValue(rowData, indices.billReceived));
  const historyRows = fullApplicationRows.filter(({ rowData }) => hasValue(rowData, indices.billReceived));
  const currentRows = (activeTab === 'pending' ? pendingRows : historyRows).filter(({ rowData }) => {
    if (!searchQuery) return true;
    return rowData.some((cell) => cell && cell.toString().toLowerCase().includes(searchQuery.toLowerCase()));
  });

  const openModal = (item, step) => {
    setSelectedItem(item);
    setModalStep(step);
    setBillFiles([null, null, null]);
  };

  const selectBillFile = (index, file) => {
    if (!file) return;
    setBillFiles((previous) => previous.map((current, fileIndex) => fileIndex === index ? file : current));
  };

  const handleBillDrop = (event, index) => {
    event.preventDefault();
    selectBillFile(index, event.dataTransfer.files?.[0]);
  };

  const uploadFile = (file) => new Promise((resolve, reject) => {
    if (!file) return resolve('');
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const params = new URLSearchParams();
        params.append('action', 'uploadFile');
        params.append('folderId', import.meta.env.VITE_GOOGLE_DRIVE_FOLDER_ID || '');
        params.append('fileName', file.name);
        params.append('mimeType', file.type || 'application/octet-stream');
        params.append('base64Data', reader.result.toString());
        const result = await serialFetch(SCRIPT_URL, { method: 'POST', body: params }).then((res) => res.json());
        if (!result.success || !result.fileUrl) throw new Error(result.error || 'File upload failed');
        resolve(result.fileUrl);
      } catch (error) { reject(error); }
    };
    reader.onerror = () => reject(new Error('Unable to read selected file'));
    reader.readAsDataURL(file);
  });

  const submitStep = async () => {
    if (!selectedItem) return;
    if (modalStep === 'bill' && !billFiles[0]) {
      alert('Please add Bill Copy 1. Bill Copy 2 and Bill Copy 3 are optional.');
      return;
    }
    const timestamp = new Date();
    const pad = (n) => n.toString().padStart(2, '0');
    const formattedDate = `${pad(timestamp.getMonth() + 1)}/${pad(timestamp.getDate())}/${timestamp.getFullYear()} ${pad(timestamp.getHours())}:${pad(timestamp.getMinutes())}:${pad(timestamp.getSeconds())}`;
    setSubmitting(true);
    try {
      const updates = [];
      if (modalStep === 'bill') {
        const urls = await Promise.all(billFiles.map(uploadFile));
        if (indices.billReceived !== -1) updates.push({ col: indices.billReceived + 1, val: formattedDate });
        [indices.billCopy1, indices.billCopy2, indices.billCopy3].forEach((index, fileIndex) => {
          if (index !== -1) updates.push({ col: index + 1, val: urls[fileIndex] });
        });
      }
      if (!updates.length) throw new Error('Required workflow columns are not available in the FMS sheet.');

      const results = await Promise.all(updates.map(({ col, val }) => {
        const params = new URLSearchParams();
        params.append('sheetName', SHEET_NAME);
        params.append('action', 'updateCell');
        params.append('rowIndex', selectedItem.originalIndex);
        params.append('columnIndex', col);
        params.append('value', val);
        return serialFetch(SCRIPT_URL, { method: 'POST', body: params }).then((res) => res.json());
      }));
      if (!results.every((result) => result.success)) throw new Error('One or more sheet updates failed.');
      setMessage({ type: 'success', text: 'Bill Received step completed successfully. Record is now available in Tally Entry.' });
      setSelectedItem(null);
      window.dispatchEvent(new Event('fms-updated'));
      fetchData();
    } catch (error) {
      console.error('Contractor bill update error:', error);
      setMessage({ type: 'error', text: error.message || 'Unable to update workflow.' });
    } finally { setSubmitting(false); }
  };

  const displayColumns = [
    ['Application Number', indices.application],
    ['Serial Number', findIndex(['Serial Number'])],
    ['Po Number', findIndex(['Po Number', 'PO Number'])],
    ['Work Order Copy', findIndex(['Work Order Copy'])],
    ['Firm Name', findIndex(['Firm Name', 'Firm'])],
    ['Party Name', findIndex(['Party Name'])],
    ['Type Of Work', indices.typeOfWork],
    ['Lead Time To Start', findIndex(['Lead Time To Start'])],
    ['Shift Type', findIndex(['Shift Type'])],
    ['Type Of Industry', findIndex(['Type Of Industry'])],
    ['Size Of Industry', findIndex(['Size Of Industry'])],
    ['Area Of Application', findIndex(['Area Of Application'])],
    ['Qty', findIndex(['Qty', 'Quantity'])],
    ['Rate', findIndex(['Rate'])],
    ['Company', findIndex(['Company'])],
    ['Incharge', findIndex(['Incharge'])],
    ['Status 1', findIndex(['Status 1'])],
  ].filter(([, index]) => index !== -1);
  if (activeTab === 'history' && indices.billReceived !== -1) {
    displayColumns.push(['Bill Received', indices.billReceived]);
    if (indices.billCopy1 !== -1) displayColumns.push(['Bill Copy 1', indices.billCopy1]);
    if (indices.billCopy2 !== -1) displayColumns.push(['Bill Copy 2', indices.billCopy2]);
    if (indices.billCopy3 !== -1) displayColumns.push(['Bill Copy 3', indices.billCopy3]);
  }
  if (activeTab === 'pending') {
    const plannedIndex = findIndex(['Planned 1']);
    if (plannedIndex !== -1) displayColumns.unshift(['Planned Date', plannedIndex]);
  }

  return (
    <div className="animate-fade-in" style={{ paddingBottom: '3rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div><h1 style={{ fontSize: '1.75rem', marginBottom: '0.5rem' }}>Contractor Bill Received</h1><p style={{ color: 'var(--text-muted)' }}>Receive three bill copies for Full Application contractors. Completed records move to Tally Entry.</p></div>
      </div>
      {message.text && <div style={{ padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem', background: message.type === 'error' ? 'var(--error-bg)' : 'var(--success-bg)', color: message.type === 'error' ? 'var(--error-color)' : 'var(--success-color)', border: `1px solid ${message.type === 'error' ? 'var(--error-border)' : 'var(--success-border)'}` }}>{message.text}</div>}
      <div style={{ marginBottom: '1.5rem' }}><div className="tab-group"><button className={`tab-btn ${activeTab === 'pending' ? 'active' : ''}`} onClick={() => setActiveTab('pending')}>Pending ({pendingRows.length})</button><button className={`tab-btn ${activeTab === 'history' ? 'active' : ''}`} onClick={() => setActiveTab('history')}>History ({historyRows.length})</button></div></div>
      <div className="table-container">
        <div style={{ position: 'relative', marginBottom: '1.5rem', display: 'flex' }}><Search size={18} style={{ position: 'absolute', left: '1.2rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} /><input className="form-input" style={{ width: '100%', paddingLeft: '3rem' }} placeholder="Search Application Number, Firm, Party..." value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} /></div>
        {fetching ? <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}><Loader2 size={32} className="animate-spin" style={{ margin: '0 auto 1rem' }} /><p>Loading Full Application records...</p></div> : <table className="custom-table"><thead><tr>{activeTab === 'pending' && <th className="sticky-action">Action</th>}{displayColumns.map(([label]) => <th key={label}>{label}</th>)}</tr></thead><tbody>{currentRows.length === 0 ? <tr><td colSpan={displayColumns.length + (activeTab === 'pending' ? 1 : 0)} style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>No {activeTab} Full Application records found.</td></tr> : currentRows.map((item) => { const actions = activeTab === 'pending' ? [{ key: 'edit', label: 'Bill Received', onClick: () => openModal(item, 'bill') }] : []; return <tr key={item.originalIndex}>{activeTab === 'pending' && <td className="sticky-action" data-label="Action"><ActionButtons actions={actions} /></td>}{displayColumns.map(([label, index]) => <td key={label} data-label={label}><TableCellValue value={item.rowData[index]} label={label} /></td>)}</tr>; })}</tbody></table>}
      </div>
      {selectedItem && <div className="modal-overlay"><div className="modal-card animate-fade-in" style={{ maxWidth: '620px' }}><button className="modal-close-btn" onClick={() => setSelectedItem(null)}><X size={18} /></button><h2 style={{ fontSize: '1.35rem', marginBottom: '0.45rem' }}>Bill Received</h2><p style={{ color: 'var(--text-muted)', marginBottom: '1.75rem' }}>Application Number: <strong style={{ color: 'var(--text-main)' }}>{selectedItem.rowData[indices.application] || 'N/A'}</strong></p><div style={{ display: 'grid', gap: '1rem' }}>{['Bill Copy 1', 'Bill Copy 2', 'Bill Copy 3'].map((label, index) => { const file = billFiles[index]; const required = index === 0; return <div key={label}><div className="form-label" style={{ marginBottom: '0.55rem' }}>{label} {required ? <span style={{ color: 'var(--error-color)' }}>*</span> : <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>(Optional)</span>}</div><label htmlFor={`bill-copy-${index}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => handleBillDrop(event, index)} style={{ display: 'flex', alignItems: 'center', gap: '0.9rem', padding: '0.95rem 1rem', borderRadius: '14px', border: `1.5px dashed ${file ? 'var(--success-color)' : 'rgba(27, 91, 176, 0.28)'}`, background: file ? 'var(--success-bg)' : 'linear-gradient(135deg, rgba(27,91,176,0.055), rgba(255,255,255,0.92))', cursor: 'pointer', transition: 'all 0.2s ease' }}><input id={`bill-copy-${index}`} type="file" accept="application/pdf,image/*" onChange={(event) => selectBillFile(index, event.target.files?.[0])} disabled={submitting} style={{ display: 'none' }} /><span style={{ width: '42px', height: '42px', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: file ? 'rgba(32, 128, 82, 0.13)' : 'rgba(27, 91, 176, 0.12)', color: file ? 'var(--success-color)' : 'var(--primary-color)', flexShrink: 0 }}>{file ? <CheckCircle2 size={21} /> : <Upload size={21} />}</span><span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.2rem' }}><strong style={{ color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '420px' }}>{file ? file.name : 'Click to upload or drag and drop'}</strong><small style={{ color: 'var(--text-muted)' }}>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB selected` : 'PDF, JPG or PNG · one bill copy'}</small></span></label></div>; })}</div><div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '2rem' }}><button className="btn" onClick={() => setSelectedItem(null)} disabled={submitting}>Cancel</button><button className="btn btn-primary" onClick={submitStep} disabled={submitting}>{submitting ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}Save Bill Received</button></div></div></div>}
    </div>
  );
};

export default ContractorBillReceived;
