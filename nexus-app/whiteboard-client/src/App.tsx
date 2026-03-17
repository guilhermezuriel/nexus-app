import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import HostPage from './pages/HostPage'
import MirrorPage from './pages/MirrorPage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HostPage />} />
        <Route path="/mirror" element={<MirrorPage />} />
        {/* Redireciona qualquer rota desconhecida para o host */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
