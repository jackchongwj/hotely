import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { PAGE_TITLES } from '../lib/pageTitles';

const BASE = 'Hotel Admin';

const useDocumentTitle = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    const page = PAGE_TITLES[pathname];
    document.title = page ? `${page} — ${BASE}` : BASE;
  }, [pathname]);
};

export default useDocumentTitle;
