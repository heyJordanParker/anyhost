const DIRECTIVE = /^\s*(@ts-|oxlint-|eslint-|\/ <reference )/
export default {
  meta: { name: 'anyhost' },
  rules: {
    'no-comments': {
      meta: { type: 'suggestion', docs: { description: 'Code names what it does, the tests say what it must do, and CLAUDE.md holds the facts the code cannot show, so no comment holds anything.' } },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              if (DIRECTIVE.test(comment.value)) continue
              context.report({ loc: comment.loc, message: 'Write no comment. Name the code for what it does, test what it must do, and put a fact the code cannot show in CLAUDE.md.' })
            }
          },
        }
      },
    },
    'no-awaiting-matchers': {
      meta: { type: 'problem', docs: { description: "While expect().rejects or expect().resolves waits, Bun 1.4.4 drops the output and the exits of processes other tests started, so those tests hang." } },
      create(context) {
        return {
          MemberExpression(node) {
            if (node.computed || !['rejects', 'resolves'].includes(node.property.name)) return
            if (node.object.type !== 'CallExpression' || node.object.callee.name !== 'expect') return
            context.report({ node, message: 'Write expect(await resultOf(promise)).toThrow(...) with resultOf from tests/test.ts, as Bun 1.4.4 drops other tests\' process events while .rejects or .resolves waits.' })
          },
        }
      },
    },
    'spawn-env': {
      meta: { type: 'problem', docs: { description: 'Bun.spawn without env gives the child the environment the process started with, Claude Code markers included, never process.env as the program cleaned it.' } },
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee
            if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier' || callee.object.name !== 'Bun' || !['spawn', 'spawnSync'].includes(callee.property.name)) return
            const options = node.arguments[1]
            if (options?.type === 'ObjectExpression' && options.properties.some((property) => property.type === 'Property' && property.key.name === 'env')) return
            context.report({ node, message: 'Pass env to Bun.spawn, as without it the child gets the environment this process started with, Claude Code markers included.' })
          },
        }
      },
    },
  },
}
