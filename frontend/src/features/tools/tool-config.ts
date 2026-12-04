import { Camera, RefreshCcw, type LucideIcon } from 'lucide-react'
import type { ToolType } from '@/types'

export interface ToolConfig {
  type: ToolType
  route: string
  name: string
  tagline: string
  description: string
  icon: LucideIcon
  accent: 'cyan' | 'violet'
  status: 'Available' | 'Coming soon'
  urlLabel: string
  urlPlaceholder: string
  tips: string[]
}

export const TOOLS: Record<ToolType, ToolConfig> = {
  instagram: {
    type: 'instagram', route: '/tools/instagram', name: 'Instagram to Website', icon: Camera, accent: 'violet', status: 'Available',
    tagline: 'Turn a public Instagram presence into a business-specific website demo.',
    description: "Transform a business's Instagram presence into a professional website demo.",
    urlLabel: 'Instagram profile URL', urlPlaceholder: 'https://instagram.com/yourbusiness',
    tips: ['Use the public profile URL of the business.', 'Add a description and images if the profile has little public information.', 'Only information you provide or that is publicly available will be used — nothing is invented.'],
  },
  redesign: {
    type: 'redesign', route: '/tools/redesign', name: 'Website Redesign', icon: RefreshCcw, accent: 'cyan', status: 'Available',
    tagline: 'Analyze an existing website and create an improved experience.',
    description: 'Analyze an existing website and create an improved website experience.',
    urlLabel: 'Existing website URL', urlPlaceholder: 'https://www.example.com',
    tips: ['The original website is never modified.', 'Findings will be backed by measurable evidence.', 'Add redesign instructions to steer the new direction.'],
  },
}
