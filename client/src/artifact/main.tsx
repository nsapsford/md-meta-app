import React from 'react';
import ReactDOM from 'react-dom/client';
import ErrorBoundary from '../components/common/ErrorBoundary';
import '@fontsource-variable/inter/wght.css';
import '../index.css';
import FinderArtifact from './FinderArtifact';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <FinderArtifact />
    </ErrorBoundary>
  </React.StrictMode>,
);
