import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  HomeIcon,
  CalendarIcon,
  BedIcon,
  UsersIcon,
  CreditCardIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ShieldIcon,
  ClipboardListIcon,
  ChevronsUpDownIcon,
  PanelLeftOpenIcon,
  PanelLeftCloseIcon,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { hotelSettingsApi, approvalApi } from '../../services/api';
import { reportError } from '../../lib/toast';

interface SidebarProps {
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

const Sidebar = ({ mobileOpen, onMobileClose }: SidebarProps) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'Administrator';
  const location = useLocation();
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [hotelName, setHotelName] = useState('Hotel Admin');

  useEffect(() => {
    approvalApi.pendingCount().then(({ count }) => setPendingApprovals(count)).catch(() => { /* the badge is optional */ });
  }, [location.pathname]);

  useEffect(() => {
    hotelSettingsApi.get()
      .then(({ settings }) => { if (settings.name) setHotelName(settings.name); })
      .catch(reportError);
  }, []);
  const [expandedSections, setExpandedSections] = useState<string[]>([
  'booking',
  'rooms',
  'guests',
  'finance',
  'staff',
  'settings']
  );
  // Auto-expand section based on active route
  // Close mobile drawer on navigation
  useEffect(() => { onMobileClose?.(); }, [location.pathname]);

  useEffect(() => {
    const path = location.pathname;
    if (path.includes('/booking') && !expandedSections.includes('booking')) {
      setExpandedSections((prev) => [...prev, 'booking']);
    } else if (path.includes('/staff') && !expandedSections.includes('staff')) {
      setExpandedSections((prev) => [...prev, 'staff']);
    } else if ((path === '/rooms/management' || path === '/rooms/types' || path === '/settings/users' || path === '/settings/hotel') && !expandedSections.includes('settings')) {
      setExpandedSections((prev) => [...prev, 'settings']);
    } else if (path.includes('/rooms') && !expandedSections.includes('rooms')) {
      setExpandedSections((prev) => [...prev, 'rooms']);
    } else if (path.includes('/guests') && !expandedSections.includes('guests')) {
      setExpandedSections((prev) => [...prev, 'guests']);
    } else if (path.includes('/finance') && !expandedSections.includes('finance')) {
      setExpandedSections((prev) => [...prev, 'finance']);
    }
  }, [location.pathname]);
  const toggleSection = (section: string) => {
    setExpandedSections((prev) =>
    prev.includes(section) ?
    prev.filter((s) => s !== section) :
    [...prev, section]
    );
  };
  const isExpanded = (section: string) => expandedSections.includes(section);
  const allCollapsed = expandedSections.length === 0;
  const ALL_SECTIONS = isAdmin
    ? ['booking', 'rooms', 'guests', 'finance', 'staff', 'settings']
    : ['booking', 'rooms', 'guests', 'finance', 'staff'];
  const toggleAll = () =>
    setExpandedSections(allCollapsed ? ALL_SECTIONS : []);
  const navLinkClass = ({ isActive }: {isActive: boolean;}) =>
  `flex items-center px-3.5 py-2 text-sm font-bold rounded-md transition-colors ${isActive ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'}`;
  const childNavLinkClass = ({ isActive }: {isActive: boolean;}) =>
  `flex items-center pl-11 pr-4 py-2 text-sm font-medium rounded-md transition-colors ${isActive ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'}`;
  // `open` is false while the desktop rail is collapsed: only icons show, and section children stay hidden.
  const renderNav = (open: boolean, desktop: boolean) => {
  // Labels fade rather than clip, so the collapsed rail never shows half a word.
  const label = `whitespace-nowrap transition-opacity duration-150 ${open ? 'opacity-100 delay-75' : 'opacity-0'}`;
  const path = location.pathname;
  const sectionOf = (key: string) => {
    if (key === 'booking') return path.startsWith('/booking');
    if (key === 'rooms') return path.startsWith('/rooms') && !['/rooms/management', '/rooms/types'].includes(path);
    if (key === 'guests') return path.startsWith('/guests');
    if (key === 'finance') return path.startsWith('/finance');
    if (key === 'staff') return path.startsWith('/staff');
    return ['/rooms/management', '/rooms/types'].includes(path) || path.startsWith('/settings');
  };
  const sectionBtn = (key: string) =>
    `w-full flex items-center justify-between px-3.5 py-2 text-sm font-bold uppercase tracking-wider rounded-md transition-colors ${
      !open && sectionOf(key)
        ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
        : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
    }`;
  return (
    <>
      <div className="h-16 flex items-center pl-5 pr-4 border-b dark:border-gray-700 shrink-0">
        <h1 className="text-xl font-bold text-blue-700 dark:text-blue-400 flex items-center min-w-0">
          <BedIcon className="w-6 h-6 mr-3 shrink-0" />
          <span className={`truncate ${label}`}>{hotelName}</span>
        </h1>
      </div>

      <div className="flex flex-col flex-1 overflow-y-auto overflow-x-hidden scrollbar-hide py-4 px-2 space-y-1">
        {/* Dashboard - Top Level */}
        <NavLink to="/dashboard" className={navLinkClass}>
          <HomeIcon className="h-5 w-5 mr-3 shrink-0" />
          <span className={label}>Dashboard</span>
        </NavLink>

        <div className="my-4 border-t border-gray-200 dark:border-gray-700 mx-2"></div>

        {/* Booking Section */}
        <div>
          <button
            onClick={() => toggleSection('booking')}
            className={sectionBtn('booking')}>

            <div className="flex items-center">
              <CalendarIcon className="h-5 w-5 mr-3 shrink-0" />
              <span className={label}>Booking</span>
            </div>
            {isExpanded('booking') ?
            <ChevronDownIcon className="h-3 w-3" /> :

            <ChevronRightIcon className="h-3 w-3" />
            }
          </button>
          {open && isExpanded('booking') &&
          <div className="mt-1 space-y-1">
              <NavLink to="/booking/reservations" className={childNavLinkClass}>
                Reservation List
              </NavLink>
              <NavLink to="/booking/new" className={childNavLinkClass}>
                New Booking
              </NavLink>
            </div>
          }
        </div>

        {/* Room Section */}
        <div className="mt-2">
          <button
            onClick={() => toggleSection('rooms')}
            className={sectionBtn('rooms')}>

            <div className="flex items-center">
              <BedIcon className="h-5 w-5 mr-3 shrink-0" />
              <span className={label}>Room</span>
            </div>
            {isExpanded('rooms') ?
            <ChevronDownIcon className="h-3 w-3" /> :

            <ChevronRightIcon className="h-3 w-3" />
            }
          </button>
          {open && isExpanded('rooms') &&
          <div className="mt-1 space-y-1">
              <NavLink to="/rooms/availability" className={childNavLinkClass}>
                Room Availability
              </NavLink>
              <NavLink to="/rooms/matrix" className={childNavLinkClass}>
                Room Assignment
              </NavLink>
              <NavLink to="/rooms/housekeeping" className={childNavLinkClass}>
                Housekeeping &amp; Maintenance
              </NavLink>
              <NavLink to="/rooms/inventory" className={childNavLinkClass}>
                Inventory
              </NavLink>
            </div>
          }
        </div>

        {/* Guests Section */}
        <div className="mt-2">
          <button
            onClick={() => toggleSection('guests')}
            className={sectionBtn('guests')}>

            <div className="flex items-center">
              <UsersIcon className="h-5 w-5 mr-3 shrink-0" />
              <span className={label}>Guests</span>
            </div>
            {isExpanded('guests') ?
            <ChevronDownIcon className="h-3 w-3" /> :

            <ChevronRightIcon className="h-3 w-3" />
            }
          </button>
          {open && isExpanded('guests') &&
          <div className="mt-1 space-y-1">
              <NavLink to="/guests/check-in-out" className={childNavLinkClass}>
                Check-In / Out
              </NavLink>
              <NavLink to="/guests/management" className={childNavLinkClass}>
                Guest Management
              </NavLink>
            </div>
          }
        </div>

        {/* Finance Section */}
        <div className="mt-2">
          <button
            onClick={() => toggleSection('finance')}
            className={sectionBtn('finance')}>

            <div className="flex items-center">
              <CreditCardIcon className="h-5 w-5 mr-3 shrink-0" />
              <span className={label}>Finance</span>
            </div>
            {isExpanded('finance') ?
            <ChevronDownIcon className="h-3 w-3" /> :

            <ChevronRightIcon className="h-3 w-3" />
            }
          </button>
          {open && isExpanded('finance') &&
          <div className="mt-1 space-y-1">
              <NavLink to="/finance/billing" className={childNavLinkClass}>
                Billing
              </NavLink>
              {isAdmin && (
                <NavLink to="/finance/platforms" className={childNavLinkClass}>
                  Booking Platforms
                </NavLink>
              )}
              {isAdmin && (
                <NavLink to="/finance/rates" className={childNavLinkClass}>
                  Rates
                </NavLink>
              )}
              <NavLink to="/finance/reports" className={childNavLinkClass}>
                Reports
              </NavLink>
            </div>
          }
        </div>
        {/* Staff Section */}
        <div className="mt-2">
          <button
            onClick={() => toggleSection('staff')}
            className={sectionBtn('staff')}>
            <div className="flex items-center">
              <span className="relative mr-3 shrink-0"><ClipboardListIcon className="h-5 w-5" />{!open && pendingApprovals > 0 && <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-gray-800" aria-label={`${pendingApprovals} approvals pending`} />}</span>
              <span className={label}>Staff</span>
            </div>
            {isExpanded('staff') ?
            <ChevronDownIcon className="h-3 w-3" /> :
            <ChevronRightIcon className="h-3 w-3" />
            }
          </button>
          {open && isExpanded('staff') &&
          <div className="mt-1 space-y-1">
              <NavLink to="/staff/announcements" className={childNavLinkClass}>
                Announcements
              </NavLink>
              <NavLink to="/staff/shifts" className={childNavLinkClass}>
                Shift Schedule
              </NavLink>
              <NavLink to="/staff/approvals" className={childNavLinkClass}>
                <span className="flex items-center justify-between w-full">
                  Approvals
                  {pendingApprovals > 0 && (
                    <span className="ml-2 min-w-[1.25rem] px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-xs font-semibold text-center" aria-label={`${pendingApprovals} pending`}>
                      {pendingApprovals}
                    </span>
                  )}
                </span>
              </NavLink>
              {isAdmin && (
                <NavLink to="/staff/activity-log" className={childNavLinkClass}>
                  Activity Log
                </NavLink>
              )}
            </div>
          }
        </div>

        {/* Settings Section — admin only */}
        {isAdmin && (
          <div className="mt-2">
            <button
              onClick={() => toggleSection('settings')}
              className={sectionBtn('settings')}>

              <div className="flex items-center">
                <ShieldIcon className="h-5 w-5 mr-3 shrink-0" />
                <span className={label}>Settings</span>
              </div>
              {isExpanded('settings') ?
              <ChevronDownIcon className="h-3 w-3" /> :
              <ChevronRightIcon className="h-3 w-3" />
              }
            </button>
            {open && isExpanded('settings') &&
            <div className="mt-1 space-y-1">
                <NavLink to="/rooms/management" className={childNavLinkClass}>
                  Room Management
                </NavLink>
                <NavLink to="/rooms/types" className={childNavLinkClass}>
                  Room Types
                </NavLink>
                <NavLink to="/settings/users" className={childNavLinkClass}>
                  User Management
                </NavLink>
                <NavLink to="/settings/hotel" className={childNavLinkClass}>
                  Hotel Settings
                </NavLink>
              </div>
            }
          </div>
        )}
      </div>

      <div className="p-2 border-t dark:border-gray-700 shrink-0">
        <div className="relative">
          {desktop && (
            <button
              onClick={() => setPinned((v) => !v)}
              aria-pressed={pinned}
              title={pinned ? 'Collapse sidebar to icons' : 'Expand sidebar and keep it open'}
              className="w-full flex items-center px-3.5 py-2 text-sm font-medium rounded-md text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
            >
              {pinned ? <PanelLeftCloseIcon className="h-5 w-5 mr-3 shrink-0" /> : <PanelLeftOpenIcon className="h-5 w-5 mr-3 shrink-0" />}
              <span className={label}>{pinned ? 'Collapse sidebar' : 'Expand sidebar'}</span>
            </button>
          )}
          <button
            onClick={toggleAll}
            title={allCollapsed ? 'Expand all menus' : 'Collapse all menus'}
            aria-label={allCollapsed ? 'Expand all menus' : 'Collapse all menus'}
            tabIndex={open ? 0 : -1}
            className={`absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded-md text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-700 transition-[color,background-color,opacity] shrink-0 ${open ? 'opacity-100 delay-75' : 'opacity-0 pointer-events-none'}`}
          >
            <ChevronsUpDownIcon className="h-4 w-4" />
          </button>
        </div>
        <p className={`px-3.5 pt-1 text-xs text-gray-400 dark:text-gray-500 ${label}`}>v1.2.0</p>
      </div>
    </>
  );
  };

  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(() => localStorage.getItem('hotely-sidebar-pinned') === '1');
  useEffect(() => { localStorage.setItem('hotely-sidebar-pinned', pinned ? '1' : '0'); }, [pinned]);
  // Leaving the rail waits a beat, so a slip of the mouse does not collapse it.
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enter = () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); setHovered(true); };
  const leave = () => { leaveTimer.current = setTimeout(() => setHovered(false), 150); };
  const open = pinned || hovered;

  return (
    <>
      {/* Mobile backdrop + drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={onMobileClose} />
          <div className="fixed inset-y-0 left-0 w-64 bg-white dark:bg-gray-800 border-r dark:border-gray-700 flex flex-col shadow-xl z-50 overflow-y-auto scrollbar-hide">
            {renderNav(true, false)}
          </div>
        </div>
      )}
      {/* Desktop: a 4rem rail that grows over the page on hover or focus; pinning makes it push the page instead */}
      <div className={`hidden md:block shrink-0 h-screen relative z-30 transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${pinned ? 'w-64' : 'w-16'}`}>
        <div
          onMouseEnter={enter}
          onMouseLeave={leave}
          onFocus={enter}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) leave(); }}
          className={`absolute inset-y-0 left-0 overflow-hidden bg-white dark:bg-gray-800 border-r dark:border-gray-700 transition-[width,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${open ? 'w-64' : 'w-16'} ${hovered && !pinned ? 'shadow-xl' : ''}`}
        >
          <div className="w-64 h-full flex flex-col">
            {renderNav(open, true)}
          </div>
        </div>
      </div>
    </>
  );
};

export default Sidebar;
