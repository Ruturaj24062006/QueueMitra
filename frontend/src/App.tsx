import { Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { AccountPage } from './pages/AccountPage';
import { OfficerFacilitiesPage } from './pages/officer/OfficerFacilitiesPage';
import { OfficerQueuePage } from './pages/officer/OfficerQueuePage';
import { AdminFacilitiesPage } from './pages/admin/AdminFacilitiesPage';
import { DiscoverFacilitiesPage } from './pages/public/DiscoverFacilitiesPage';
import { MyTokensPage } from './pages/citizen/MyTokensPage';

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/facilities" element={<DiscoverFacilitiesPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route
          path="/account"
          element={
            <ProtectedRoute>
              <AccountPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/citizen"
          element={
            <ProtectedRoute allowedRoles={['CITIZEN']}>
              <MyTokensPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/citizen/tokens"
          element={
            <ProtectedRoute allowedRoles={['CITIZEN']}>
              <MyTokensPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/officer"
          element={
            <ProtectedRoute allowedRoles={['OFFICER']}>
              <OfficerFacilitiesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/officer/queues"
          element={
            <ProtectedRoute allowedRoles={['OFFICER']}>
              <OfficerQueuePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <ProtectedRoute allowedRoles={['ADMIN']}>
              <AdminFacilitiesPage />
            </ProtectedRoute>
          }
        />
      </Routes>
    </AuthProvider>
  );
}

export default App;
