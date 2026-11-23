import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileCheck2, Loader2, Search, X } from 'lucide-react';
import { serialFetch } from '../lib/serialFetch';
import ActionButtons from '../components/ActionButtons';
import TableCellValue from '../components/TableCell';
import { filterRowsByFirmAccess } from '../lib/accessControl';

const SCRIPT_URL = import.meta.env.VITE_APPSCRIPT_URL;
const SHEET_NAME = 'Contractor Bill Received';
const clean = (value) => (value == null ? '' : value.toString().trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
const hasValue = (row, index) => index !== -1 && row[index] != null && row[index].toString().trim() !== '';

const TallyEntry = () => {
  const [activeTab, setActiveTab] = useState('pending');
  const [headers, setHeaders] = useState([]);
  const [rows, setRows] = useState([]);
  const [fetching, setFetching] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [selectedItem, setSelectedItem] = useState(null);
  const [remark, setRemark] = useState('');

  const findIndex = (names) => {
    const aliases = names.map(clean);
    let index = headers.findIndex((header) => aliases.includes(clean(header)));
    if (index !== -1) return index;
    index = headers.findIndex((header) => aliases.some((alias) => clean(header).includes(alias)));
    return index;
  };
  const indices = useMemo(() => ({
    application: findIndex(['Application Number', 'Application No.', 'Appliction No.']),
    typeOfWork: findIndex(['Type Of Work']),
    firm: findIndex(['Firm Name', 'Firm']),
    party: findIndex(['Party Name']),
    billReceived: findIndex(['Bill Received', 'Contractor Bill Received', 'Bill Received Date', 'Actual 1']),
    tallyEntry: findIndex(['Tally Entry', 'Tally Entry Date', 'Tally Entry Done', 'Actual 2']),
    remarks: findIndex(['Remarks', 'Tally Remarks', 'Tally Entry Remark', 'Remark']),
  }), [headers]);

  const fetchData = async () => {
    setFetching(true);
    try {
      const response = await serialFetch(`${SCRIPT_URL}?sheet=${encodeURIComponent(SHEET_NAME)}`);
      const result = await response.json();
      if (!result.success || !result.data?.length) throw new Error(result.error || 'Failed to fetch FMS data');
      const headerRow = result.data.length > 5 && result.data[5].some((header) => clean(header) === 'typeofwork') ? 5 : 0;
      const detectedHeaders = result.data[headerRow] || [];
      setHeaders(detectedHeaders);
      const dataRows = result.data.slice(headerRow + 1).map((row, index) => ({ rowData: row, originalIndex: index + headerRow + 2 })).filter(({ rowData }) => rowData.some((cell) => cell != null && cell.toString().trim() !== ''));
      setRows(filterRowsByFirmAccess(dataRows, detectedHeaders, '/tally-entry'));
    } catch (error) {
      setRows([]);
      setMessage({ type: 'error', text: error.message || 'Unable to load Tally Entry records.' });
    } finally { setFetching(false); }
  };
  useEffect(() => { fetchData(); }, []);

  const fullApplications = rows.filter(({ rowData }) => clean(rowData[indices.typeOfWork]) === 'fullapplication' && hasValue(rowData, indices.billReceived));
  const pendingRows = fullApplications.filter(({ rowData }) => !hasValue(rowData, indices.tallyEntry));
  const historyRows = fullApplications.filter(({ rowData }) => hasValue(rowData, indices.tallyEntry));
  const currentRows = (activeTab === 'pending' ? pendingRows : historyRows).filter(({ rowData }) => !searchQuery || rowData.some((cell) => cell && cell.toString().toLowerCase().includes(searchQuery.toLowerCase())));

  const openTallyForm = (item) => {
    setSelectedItem(item);
    setRemark('');
  };

  const completeTallyEntry = async () => {
    const item = selectedItem;
    if (!item) return;
    if (!remark.trim()) {
      setMessage({ type: 'error', text: 'Please enter a remark before submitting Tally Entry.' });
      return;
    }
    if (indices.tallyEntry === -1) {
      setMessage({ type: 'error', text: 'Tally Entry column is not available in the Contractor Bill Received sheet.' });
      return;
    }
    setSubmitting(true);
    try {
      const now = new Date();
      const pad = (value) => value.toString().padStart(2, '0');
      const timestamp = `${pad(now.getMonth() + 1)}/${pad(now.getDate())}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
      const updates = [];
      if (indices.remarks === -1) {
        updates.push({ rowIndex: 6, columnIndex: headers.length + 1, value: 'Remarks' });
        updates.push({ rowIndex: item.originalIndex, columnIndex: headers.length + 1, value: remark.trim() });
      } else {
        updates.push({ rowIndex: item.originalIndex, columnIndex: indices.remarks + 1, value: remark.trim() });
      }
      updates.push({ rowIndex: item.originalIndex, columnIndex: indices.tallyEntry + 1, value: timestamp });
      const results = await Promise.all(updates.map(({ rowIndex, columnIndex, value }) => {
        const params = new URLSearchParams({ sheetName: SHEET_NAME, action: 'updateCell', rowIndex: String(rowIndex), columnIndex: String(columnIndex), value });
        return serialFetch(SCRIPT_URL, { method: 'POST', body: params }).then((response) => response.json());
      }));
      if (!results.every((result) => result.success)) throw new Error(results.find((result) => !result.success)?.error || 'Tally Entry update failed');
      setMessage({ type: 'success', text: 'Tally Entry completed successfully.' });
      setSelectedItem(null);
      setRemark('');
      window.dispatchEvent(new Event('fms-updated'));
      fetchData();
    } catch (error) { setMessage({ type: 'error', text: error.message || 'Unable to complete Tally Entry.' }); }
    finally { setSubmitting(false); }
  };

  const columns = [['Application Number', indices.application], ['Firm Name', indices.firm], ['Party Name', indices.party], ['Type Of Work', indices.typeOfWork], ['Bill Received', indices.billReceived]].filter(([, index]) => index !== -1);
  if (activeTab === 'history' && indices.tallyEntry !== -1) {
    if (indices.remarks !== -1) columns.push(['Remarks', indices.remarks]);
    columns.push(['Tally Entry', indices.tallyEntry]);
  }
  if (activeTab === 'pending') {
    const plannedIndex = findIndex(['Planned 2']);
    if (plannedIndex !== -1) columns.unshift(['Planned Date', plannedIndex]);
  }
  return <div className="animate-fade-in" style={{ paddingBottom: '3rem' }}>
    <div style={{ marginBottom: '2rem' }}><h1 style={{ fontSize: '1.75rem', marginBottom: '0.5rem' }}>Tally Entry</h1><p style={{ color: 'var(--text-muted)' }}>Applications with received contractor bills waiting for Tally entry.</p></div>
    {message.text && <div style={{ padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem', background: message.type === 'error' ? 'var(--error-bg)' : 'var(--success-bg)', color: message.type === 'error' ? 'var(--error-color)' : 'var(--success-color)' }}>{message.text}</div>}
    <div style={{ marginBottom: '1.5rem' }}><div className="tab-group"><button className={`tab-btn ${activeTab === 'pending' ? 'active' : ''}`} onClick={() => setActiveTab('pending')}>Pending ({pendingRows.length})</button><button className={`tab-btn ${activeTab === 'history' ? 'active' : ''}`} onClick={() => setActiveTab('history')}>History ({historyRows.length})</button></div></div>
    <div className="table-container"><div style={{ position: 'relative', marginBottom: '1.5rem' }}><Search size={18} style={{ position: 'absolute', left: '1.2rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} /><input className="form-input" style={{ width: '100%', paddingLeft: '3rem' }} placeholder="Search Application Number, Firm, Party..." value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} /></div>
      {fetching ? <div style={{ padding: '3rem', textAlign: 'center' }}><Loader2 size={32} className="animate-spin" style={{ margin: '0 auto 1rem' }} /><p>Loading Tally Entry records...</p></div> : <table className="custom-table"><thead><tr>{activeTab === 'pending' && <th className="sticky-action">Action</th>}{columns.map(([label]) => <th key={label}>{label}</th>)}</tr></thead><tbody>{currentRows.length === 0 ? <tr><td colSpan={columns.length + (activeTab === 'pending' ? 1 : 0)} style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-muted)' }}>No {activeTab} Tally Entry records found.</td></tr> : currentRows.map((item) => <tr key={item.originalIndex}>{activeTab === 'pending' && <td className="sticky-action" data-label="Action"><ActionButtons actions={[{ key: 'edit', label: 'Complete Tally Entry', onClick: () => openTallyForm(item), disabled: submitting }]} /></td>}{columns.map(([label, index]) => <td key={label} data-label={label}><TableCellValue value={item.rowData[index]} label={label} /></td>)}</tr>)}</tbody></table>}
    </div>
    {selectedItem && <div className="modal-overlay"><div className="modal-card animate-fade-in" style={{ maxWidth: '520px' }}><button className="modal-close-btn" onClick={() => setSelectedItem(null)}><X size={18} /></button><h2 style={{ fontSize: '1.3rem', marginBottom: '0.6rem' }}>Tally Entry</h2><p style={{ color: 'var(--text-muted)', marginBottom: '1.5rem' }}>Application Number: <strong style={{ color: 'var(--text-main)' }}>{selectedItem.rowData[indices.application] || 'N/A'}</strong></p><label className="form-group"><span className="form-label">Remark *</span><textarea className="form-input" rows="4" value={remark} onChange={(event) => setRemark(event.target.value)} placeholder="Enter Tally entry remark" disabled={submitting} /></label><div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem' }}><button className="btn" onClick={() => setSelectedItem(null)} disabled={submitting}>Cancel</button><button className="btn btn-primary" onClick={completeTallyEntry} disabled={submitting}>{submitting ? <Loader2 size={16} className="animate-spin" /> : <FileCheck2 size={16} />}Submit Tally Entry</button></div></div></div>}
  </div>;
};

export default TallyEntry;
