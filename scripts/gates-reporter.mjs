// Reporter do vitest usado pelo gates.mjs: o que rodou e o que não passou.
// Pulado, todo e it.fails não contam como passar; erro não tratado vai para o arquivo em que surgiu.
import { writeFileSync } from 'node:fs'

const passou = (modulo) =>
  modulo.state() === 'passed' &&
  [...modulo.children.allSuites()].every((suite) => suite.errors().length === 0) &&
  [...modulo.children.allTests()].every((teste) => teste.result().state === 'passed' && !teste.options.fails)

export default class {
  onTestRunEnd(modulos, erros) {
    const comErro = erros.map((erro) => erro.VITEST_TEST_PATH).filter(Boolean)
    const relatorio = {
      rodaram: modulos.map((modulo) => modulo.moduleId),
      falharam: [...modulos.filter((modulo) => !passou(modulo)).map((modulo) => modulo.moduleId), ...comErro],
      semOrigem: comErro.length < erros.length,
    }
    writeFileSync(process.env.GATES_RELATORIO, JSON.stringify(relatorio))
  }
}
