export const CHANGE_MESSAGES = {
  startStroke: 'start-stroke',
  appendPoint: 'append-point',
  eraseStroke: 'erase-stroke',
  setColor: 'set-color',
  setWidth: 'set-width',
  translate: 'translate',
  resize: 'resize',
  rotate: 'rotate',
  setUserName: 'set-user-name',
  setUserColor: 'set-user-color',
  undo: 'undo',
  redo: 'redo',
} as const

export type ChangeMessage = (typeof CHANGE_MESSAGES)[keyof typeof CHANGE_MESSAGES]
