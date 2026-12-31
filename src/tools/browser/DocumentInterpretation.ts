// Selected document path only; the shared selected-result implementation
// verifies actual document receipt before creating or dispatching its body.
export {prepareDocumentTransfer,discardDocumentTransfer,executeDocumentTransfer,type DocumentTransfer}
  from '../../agent-core/mcp/selectedResultInterpretation';
