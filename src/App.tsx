import { lazy } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'

// Route views are code-split: each loads its own chunk on first navigation (and
// is then precached by the service worker), so the initial bundle only carries
// the shell + shared libraries. The Suspense fallback lives in Layout.
const Library = lazy(() => import('./views/Library'))
const Search = lazy(() => import('./views/Search'))
const Upcoming = lazy(() => import('./views/Upcoming'))
const ItemDetail = lazy(() => import('./views/ItemDetail'))
const EpisodePage = lazy(() => import('./views/EpisodePage'))
const ListDetail = lazy(() => import('./views/ListDetail'))
const Stats = lazy(() => import('./views/Stats'))
const Timeline = lazy(() => import('./views/Timeline'))
const Settings = lazy(() => import('./views/Settings'))

export default function App() {
  return (
    <Routes>
      {/* All pages render inside the shared Layout (nav + <Outlet/>). */}
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/library" replace />} />
        <Route path="/library" element={<Library />} />
        <Route path="/search" element={<Search />} />
        <Route path="/upcoming" element={<Upcoming />} />
        <Route path="/stats" element={<Stats />} />
        <Route path="/timeline" element={<Timeline />} />
        <Route path="/item/:id" element={<ItemDetail />} />
        <Route path="/item/:id/episode/:season/:episode" element={<EpisodePage />} />
        <Route path="/list/:id" element={<ListDetail />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/library" replace />} />
      </Route>
    </Routes>
  )
}
