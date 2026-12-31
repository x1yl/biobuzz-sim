{
  "version": "2.0.0",
  "timestamp": "2026-12-30T00:00:00.000Z",
  "startPoint": {
    "x": 7.35,
    "y": 80.55,
    "name": "Red Start (left wall mid)",
    "locked": false,
    "headingDeg": 0
  },
  "lines": [
    {
      "id": "line-red-first-01",
      "color": "#4e79a7",
      "name": "firstPath - LEAVE to audience-side RED shooting spot",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 19.55,
        "y": 17.65
      },
      "controlPoints": [
        {
          "x": 12.75,
          "y": 55.75
        }
      ],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 44,
        "startDeg": 0,
        "endDeg": 44,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 0,
                "endDeg": 44
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-red-first-02",
      "color": "#4e79a7",
      "name": "firstPath - align audience-side RED shooting spot",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 15.75,
        "y": 25.75
      },
      "controlPoints": [],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 35,
        "startDeg": 44,
        "endDeg": 35,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 44,
                "endDeg": 35
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-red-sweep-01",
      "color": "#f28e2b",
      "name": "sweepPath - turn toward bottom wall",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 16.25,
        "y": 12.75
      },
      "controlPoints": [],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": -90,
        "startDeg": 35,
        "endDeg": -90,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": 35,
                "endDeg": -90
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-red-sweep-02",
      "color": "#f28e2b",
      "name": "sweepPath - sweep RED GARDEN row with intake",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 7.55,
        "y": 12.75
      },
      "controlPoints": [],
      "heading": {
        "type": "constant",
        "reverse": false,
        "degrees": -90,
        "startDeg": -90,
        "endDeg": -90,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "constant",
              "reversed": false,
              "parameters": {
                "degrees": -90
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-red-far-01",
      "color": "#b07aa1",
      "name": "farPath - up left side and across above HIVE",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 15.75,
        "y": 128.75
      },
      "controlPoints": [
        {
          "x": 22.75,
          "y": 50.75
        },
        {
          "x": 22.75,
          "y": 95.75
        }
      ],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": -57,
        "startDeg": -90,
        "endDeg": -57,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": -90,
                "endDeg": -57
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-red-far-02",
      "color": "#b07aa1",
      "name": "farPath - align far-side RED shooting spot",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 30.75,
        "y": 128.75
      },
      "controlPoints": [],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": -57,
        "startDeg": -57,
        "endDeg": -57,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": -57,
                "endDeg": -57
              }
            }
          ]
        }
      }
    },
    {
      "id": "line-red-park-01",
      "color": "#59a14f",
      "name": "parkPath - PARK in RED LOADING ZONE",
      "locked": false,
      "waitBeforeMs": 0,
      "waitAfterMs": 0,
      "waitBeforeName": "",
      "waitAfterName": "",
      "kind": "atomic",
      "endPoint": {
        "x": 8.25,
        "y": 104.75
      },
      "controlPoints": [],
      "heading": {
        "type": "linear",
        "reverse": false,
        "degrees": 0,
        "startDeg": -57,
        "endDeg": 0,
        "piecewiseHeading": {
          "segments": [
            {
              "startProgress": 0,
              "endProgress": 1,
              "interpolationType": "linear",
              "reversed": false,
              "parameters": {
                "startDeg": -57,
                "endDeg": 0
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
      ],
      "color": "#dc2626",
      "fillColor": "#ff6b6b"
    },
    {
      "id": "biobuzz-blue-hive",
      "name": "Blue HIVE",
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
      ],
      "color": "#2563eb",
      "fillColor": "#60a5fa"
    },
    {
      "id": "biobuzz-flower-top",
      "name": "Scoring-Side FLOWER",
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
      ],
      "color": "#dc2626",
      "fillColor": "#ff6b6b"
    },
    {
      "id": "biobuzz-flower-right",
      "name": "Blue Alliance FLOWER",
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
      ],
      "color": "#2563eb",
      "fillColor": "#60a5fa"
    },
    {
      "id": "biobuzz-flower-bottom",
      "name": "Audience-Side FLOWER",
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
      ],
      "color": "#2563eb",
      "fillColor": "#60a5fa"
    },
    {
      "id": "biobuzz-flower-left",
      "name": "Red Alliance FLOWER",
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
      ],
      "color": "#dc2626",
      "fillColor": "#ff6b6b"
    }
  ],
  "sequence": [
    {
      "kind": "path",
      "lineId": "line-red-first-01"
    },
    {
      "kind": "path",
      "lineId": "line-red-first-02"
    },
    {
      "kind": "path",
      "lineId": "line-red-sweep-01"
    },
    {
      "kind": "path",
      "lineId": "line-red-sweep-02"
    },
    {
      "kind": "path",
      "lineId": "line-red-far-01"
    },
    {
      "kind": "path",
      "lineId": "line-red-far-02"
    },
    {
      "kind": "path",
      "lineId": "line-red-park-01"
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
