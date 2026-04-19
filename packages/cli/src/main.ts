import { PACKAGE_NAME } from '@scratch/core'

export const CLI_NAME = '@scratch/cli'

export function greet(): string {
  return `${CLI_NAME} wired to ${PACKAGE_NAME}`
}

if (import.meta.main) {
  console.log(greet())
}
