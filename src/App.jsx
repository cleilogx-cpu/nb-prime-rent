import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './hooks/useAuth.jsx'
import { CompanyProvider } from './hooks/CompanyProvider.jsx'
import AppLayout from './layouts/AppLayout.jsx'
import Login from './pages/Login.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Vehicles from './pages/Vehicles.jsx'
import Locations from './pages/Locations.jsx'
import Payments from './pages/Payments.jsx'
import Contracts from './pages/Contracts.jsx'
import Deposits from './pages/Deposits.jsx'
import Expenses from './pages/Expenses.jsx'
import Historico from './pages/Historico.jsx'
import Help from './pages/Help.jsx'
import Inspections from './pages/Inspections.jsx'
import InspectionDetail from './pages/InspectionDetail.jsx'
import Settings from './pages/Settings.jsx'
import RemoteInspection from './pages/RemoteInspection.jsx'
import AdminRoute from './components/AdminRoute.jsx'
import PlaceholderPage from './pages/PlaceholderPage.jsx'
import ProtectedRoute from './components/ProtectedRoute.jsx'

function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <CompanyProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          {/* Página pública do locatário: sem login, o servidor valida o link. */}
          <Route path="/vistoria-remota/:token" element={<RemoteInspection />} />

          <Route
            path="/"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="vehicles" element={<Vehicles />} />
            <Route path="locations" element={<Locations />} />
            <Route path="contracts" element={<Contracts />} />
            <Route path="payments" element={<Payments />} />
            <Route
              path="recebimentos"
              element={<PlaceholderPage title="Recebimentos" description="Controle de pagamentos e recebimentos com fluxo financeiro claro." />}
            />
            <Route path="caucoes" element={<Deposits />} />
            <Route path="despesas" element={<Expenses />} />
            <Route
              path="manutencao"
              element={<PlaceholderPage title="Manutenção" description="Acompanhe revisões e alertas de quilometragem." />}
            />
            <Route path="historico" element={<Historico />} />
            <Route path="vistorias" element={<Inspections />} />
            <Route path="vistorias/:id" element={<InspectionDetail />} />
            <Route path="ajuda" element={<Help />} />
            <Route path="configuracoes" element={<AdminRoute><Settings /></AdminRoute>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        </CompanyProvider>
      </AuthProvider>
    </HashRouter>
  )
}

export default App
