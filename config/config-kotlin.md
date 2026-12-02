# Kotlin station

Guidance for the Planner, read with `brigade-config station guidance kotlin`. Quote the parts
an item needs into its packet; cooks see only the packet.

This station only adds to code. Every code rule, tier row and handoff step still applies.

## Verify

- The gate is `./gradlew build` when the repo has an executable `./gradlew`, and `gradle build`
  otherwise. `build` runs the tests and every check the build applies, detekt or ktlint
  included. Paste the same command into each packet's Verify step.
- A narrowed run such as `./gradlew :service:test --tests 'acme.WidgetTest'` proves one module
  or class, not the build. Record it as targeted and still run the full gate before handoff.
- Evidence is the Gradle result line (`BUILD SUCCESSFUL` or `BUILD FAILED`), the test counts
  from the JUnit report, and any detekt or ktlint findings, pasted from the real output.

## Packets

- Paste the real signatures a change must fit: the class, interface or data class with its
  annotations, the function with its parameter and return types, and the package line.
- Name the module when the build has more than one, and give its own test task.
- A change to `build.gradle.kts`, `settings.gradle.kts`, the version catalog or the Kotlin or
  JVM version is its own item, flagged heavy, because every module builds against it.
- Tests go under `src/test/kotlin` in the same package as the code they cover, with the test
  framework the repo already uses. Never weaken, disable or skip a failing test to get a green
  build.
- Keep detekt and ktlint clean for the touched files; never add a baseline entry or a
  `@Suppress` to pass them.

## Cooks

- Run Gradle only through the gate command or the packet's narrowed command.
- Read the test report under `build/reports/tests/` or `build/test-results/` when a test
  fails, and quote the failing assertion in the report.
