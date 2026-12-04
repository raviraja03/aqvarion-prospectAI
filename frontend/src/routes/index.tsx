import { Suspense, lazy } from 'react'
import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router-dom'
import { AppLayout } from '@/layouts/app-layout'
import { useAuth } from '@/hooks/use-auth'
import { Skeleton } from '@/components/ui/misc'

const Login = lazy(() => import('@/pages/login'))
const Overview = lazy(() => import('@/pages/overview'))
const Tools = lazy(() => import('@/pages/tools'))
const Instagram = lazy(() => import('@/pages/instagram'))
const Redesign = lazy(() => import('@/pages/redesign'))
const Projects = lazy(() => import('@/pages/projects'))
const ProjectDetail = lazy(() => import('@/pages/project-detail'))
const AnalysisPage = lazy(() => import('@/pages/analysis'))
const GenerationPage = lazy(() => import('@/pages/generation'))
const Demos = lazy(() => import('@/pages/demos'))
const DemoPublic = lazy(() => import('@/pages/demo-public'))
const Settings = lazy(() => import('@/pages/settings'))
const NotFound = lazy(() => import('@/pages/not-found'))

function Protected() {
  const { user } = useAuth()
  const loc = useLocation()
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />
  return <AppLayout />
}

const Fallback = () => <div className="space-y-4 p-6"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-64" /></div>
const Root = () => <Suspense fallback={<Fallback />}><Outlet /></Suspense>

export const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      { path: '/login', element: <Login /> },
      { path: '/d/:slug', element: <DemoPublic /> },
      {
        element: <Protected />,
        children: [
          { index: true, element: <Overview /> },
          { path: 'tools', element: <Tools /> },
          { path: 'tools/instagram', element: <Instagram /> },
          { path: 'tools/redesign', element: <Redesign /> },
          { path: 'projects', element: <Projects /> },
          { path: 'projects/:id', element: <ProjectDetail /> },
          { path: 'analyses/:id', element: <AnalysisPage /> },
          { path: 'generations/:id', element: <GenerationPage /> },
          { path: 'demos', element: <Demos /> },
          { path: 'settings', element: <Settings /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
])
