// Payments: A:L contains input data, M is formula-driven Planned, N is Actual.
// Keep this check at the request boundary so every payment form uses it.
export const guardPaymentWrite = (body) => {
  if (!(body instanceof URLSearchParams) || body.get('sheetName') !== 'Payments') return body;

  const action = body.get('action');
  if (action === 'updateCell') {
    const column = Number(body.get('columnIndex'));
    if (column !== 12 && column !== 14) {
      throw new Error('Payments can only update Status (L) and Actual (N). Planned (M) is protected.');
    }
    return body;
  }

  if (action === 'insert') {
    const row = JSON.parse(body.get('rowData'));
    if (!Array.isArray(row) || row.slice(12).some(value => value !== '' && value != null)) {
      throw new Error('Payment entry must stay within columns A:L. Formula columns are protected.');
    }
    const safeBody = new URLSearchParams(body);
    // Even empty values would overwrite formulas if included in the written range.
    safeBody.set('rowData', JSON.stringify(row.slice(0, 12)));
    return safeBody;
  }

  throw new Error('Unsupported payment write. Formula columns are protected.');
};
