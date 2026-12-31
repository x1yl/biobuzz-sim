{
  "version": "2.0.0",
  "timestamp": "2026-12-31T05:06:13.915Z",
  "startPoint": {
    "x": 134.21,
    "y": 15.63,
    "name": "Blue Start (right wall lower)",
    "locked": false,
    "headingDeg": 180
  },
  "lines": [
    {
      "id": "line-blue-first-01",
      "color": "#4e79a7",
      "name": "firstPath - RIGHT WALL LOWER to audience-side BLUE shooting spot",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 125.75,
        "y": 115.75
      },
      "controlPoints": [
        {
          "x": 130.75,
          "y": 65.75
        }
      ],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 215,
        "startDeg": 180,
        "endDeg": 215,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 180,
                "endDeg": 215
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-blue-sweep-01",
      "color": "#f28e2b",
      "name": "sweepPath - turn toward top wall",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 125.25,
        "y": 128.75
      },
      "controlPoints": [],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 90,
        "startDeg": 215,
        "endDeg": 90,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 215,
                "endDeg": 90
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-blue-sweep-02",
      "color": "#f28e2b",
      "name": "sweepPath - sweep BLUE GARDEN row with intake",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 133.95,
        "y": 128.75
      },
      "controlPoints": [],
      "heading": {
        "type": "constant",
        "reverse": false,
        "degrees": 90,
        "startDeg": 90,
        "endDeg": 90,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "constant",
              "reversed": false,
              "parameters": {
                "degrees": 90
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-blue-far-01",
      "color": "#b07aa1",
      "name": "farPath - down right side and across below HIVE",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 125.75,
        "y": 12.75
      },
      "controlPoints": [
        {
          "x": 118.75,
          "y": 90.75
        },
        {
          "x": 118.75,
          "y": 45.75
        }
      ],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 123,
        "startDeg": 90,
        "endDeg": 123,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 90,
                "endDeg": 123
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-blue-far-02",
      "color": "#b07aa1",
      "name": "farPath - align far-side BLUE shooting spot",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 110.75,
        "y": 12.75
      },
      "controlPoints": [],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 123,
        "startDeg": 123,
        "endDeg": 123,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 123,
                "endDeg": 123
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-blue-park-01",
      "color": "#59a14f",
      "name": "parkPath - PARK in BLUE LOADING ZONE",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 133.25,
        "y": 36.75
      },
      "controlPoints": [],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 180,
        "startDeg": 123,
        "endDeg": 180,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 123,
                "endDeg": 180
              }
            }
          ]
        }
      }
    }
  ],
  "shapes": [
    {
      "id": "biobuzz-red-hive",
      "name": "Red HIVE",
      "color": "#dc2626",
      "fillColor": "#ff6b6b",
      "vertices": [
        {
          "x": 46,
          "y": 50
        },
        {
          "x": 48.6,
          "y": 50
        },
        {
          "x": 48.6,
          "y": 91.4
        },
        {
          "x": 46,
          "y": 91.4
        }
      ]
    },
    {
      "id": "biobuzz-blue-hive",
      "name": "Blue HIVE",
      "color": "#2563eb",
      "fillColor": "#60a5fa",
      "vertices": [
        {
          "x": 96.5,
          "y": 91.4
        },
        {
          "x": 93.9,
          "y": 91.4
        },
        {
          "x": 93.9,
          "y": 50
        },
        {
          "x": 96.5,
          "y": 50
        }
      ]
    },
    {
      "id": "biobuzz-flower-top",
      "name": "Scoring-Side FLOWER",
      "color": "#dc2626",
      "fillColor": "#ff6b6b",
      "vertices": [
        {
          "x": 43.4,
          "y": 141.5
        },
        {
          "x": 50.1,
          "y": 141.5
        },
        {
          "x": 50.1,
          "y": 139.4
        },
        {
          "x": 46.75,
          "y": 137.7
        },
        {
          "x": 43.4,
          "y": 139.4
        }
      ]
    },
    {
      "id": "biobuzz-flower-right",
      "name": "Blue Alliance FLOWER",
      "color": "#2563eb",
      "fillColor": "#60a5fa",
      "vertices": [
        {
          "x": 141.5,
          "y": 98.1
        },
        {
          "x": 139.4,
          "y": 98.1
        },
        {
          "x": 137.7,
          "y": 94.75
        },
        {
          "x": 139.4,
          "y": 91.4
        },
        {
          "x": 141.5,
          "y": 91.4
        }
      ]
    },
    {
      "id": "biobuzz-flower-bottom",
      "name": "Audience-Side FLOWER",
      "color": "#2563eb",
      "fillColor": "#60a5fa",
      "vertices": [
        {
          "x": 91.15,
          "y": 0
        },
        {
          "x": 97.8,
          "y": 0
        },
        {
          "x": 97.8,
          "y": 2.1
        },
        {
          "x": 94.5,
          "y": 3.8
        },
        {
          "x": 91.15,
          "y": 2.1
        }
      ]
    },
    {
      "id": "biobuzz-flower-left",
      "name": "Red Alliance FLOWER",
      "color": "#dc2626",
      "fillColor": "#ff6b6b",
      "vertices": [
        {
          "x": 0,
          "y": 50.35
        },
        {
          "x": 2.1,
          "y": 50.35
        },
        {
          "x": 3.8,
          "y": 47
        },
        {
          "x": 2.1,
          "y": 43.65
        },
        {
          "x": 0,
          "y": 43.65
        }
      ]
    }
  ],
  "sequence": [
    {
      "kind": "path",
      "lineId": "line-blue-first-01"
    },
    {
      "kind": "path",
      "lineId": "line-blue-sweep-01"
    },
    {
      "kind": "path",
      "lineId": "line-blue-sweep-02"
    },
    {
      "kind": "path",
      "lineId": "line-blue-far-01"
    },
    {
      "kind": "path",
      "lineId": "line-blue-far-02"
    },
    {
      "kind": "path",
      "lineId": "line-blue-park-01"
    }
  ],
  "fieldPoints": [],
  "robot": {
    "forwardVelocity": 75,
    "strafeVelocity": 65,
    "aVelocity": 3.141592653589793,
    "kFriction": 0.1,
    "rLength": 17.75,
    "rWidth": 15,
    "drivetrainOffsetX": 0,
    "drivetrainOffsetY": 0,
    "safetyMargin": 1.5,
    "maxAcceleration": 50,
    "maxDeceleration": 50
  },
  "activePaths": []
}
