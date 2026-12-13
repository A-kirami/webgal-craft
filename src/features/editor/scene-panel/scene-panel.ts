import type { AbsPath } from '~/domain/path'

export interface ScenePanelTreeNode {
  id: string
  isDir: boolean
  name: string
  path: AbsPath
  children?: ScenePanelTreeNode[]
}

const emptyChildren: ScenePanelTreeNode[] = []

// Reka recognizes a branch by the presence of a children array, even before it is loaded.
export function getSceneTreeChildren(node: ScenePanelTreeNode): ScenePanelTreeNode[] | undefined {
  return node.isDir ? node.children ?? emptyChildren : undefined
}
