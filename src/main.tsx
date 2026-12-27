import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { HomePage } from './HomePage.tsx'
import { RoomPage } from './RoomPage.tsx'
import { ThemeSwitch } from './ThemeSwitch.tsx'
import './style.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div className="top-bar"><ThemeSwitch /></div>
    <BrowserRouter>
      <Routes>
        <Route path="/r/:code" element={<RoomPage />} />
        <Route path="*" element={<HomePage />} />
      </Routes>
    </BrowserRouter>
    {/* 書きかけの質問が消えないように、別のタブで開く */}
    <footer><a href="https://github.com/shigeya-t/supa-qa" target="_blank" rel="noreferrer">GitHub</a></footer>
  </StrictMode>,
)
